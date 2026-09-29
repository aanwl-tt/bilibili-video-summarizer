import type { Chapter, SummaryResult } from "../shared/types/api";
import type { SubtitleSegment } from "../shared/types/video";
import { createChunkPlan, renderChunk } from "./chunks";
import { validateChunk } from "./schema";

export interface QualityFixture {
  id: string;
  title: string;
  chunkChars: number;
  segments: SubtitleSegment[];
  requiredFacts: Array<{ description: string; pattern: string }>;
  forbiddenClaims: Array<{ description: string; pattern: string }>;
  allowedTimeRanges: Array<[number, number]>;
  notes: string;
}
export function validateFixtures(value: unknown): QualityFixture[] {
  if (!Array.isArray(value) || !value.length) throw new Error("评测样本为空");
  const ids = new Set<string>();
  for (const fixture of value as QualityFixture[]) {
    if (
      !fixture ||
      typeof fixture.id !== "string" ||
      ids.has(fixture.id) ||
      typeof fixture.title !== "string" ||
      !Number.isInteger(fixture.chunkChars) ||
      fixture.chunkChars < 1000 ||
      fixture.chunkChars > 12000 ||
      !Array.isArray(fixture.segments) ||
      !fixture.segments.length ||
      !Array.isArray(fixture.requiredFacts) ||
      !Array.isArray(fixture.forbiddenClaims) ||
      !Array.isArray(fixture.allowedTimeRanges)
    )
      throw new Error("评测样本格式无效");
    ids.add(fixture.id);
    createChunkPlan(fixture.segments, fixture.chunkChars);
    for (const fact of [...fixture.requiredFacts, ...fixture.forbiddenClaims]) {
      if (
        !fact ||
        typeof fact.description !== "string" ||
        typeof fact.pattern !== "string"
      )
        throw new Error("评测事实格式无效");
      new RegExp(fact.pattern, "u");
    }
    if (
      fixture.allowedTimeRanges.some(
        ([from, to]) =>
          !Number.isFinite(from) ||
          !Number.isFinite(to) ||
          from < 0 ||
          to < from,
      )
    )
      throw new Error("评测时间范围无效");
  }
  return value;
}
export function inspectFixture(fixture: QualityFixture) {
  const plan = createChunkPlan(fixture.segments, fixture.chunkChars);
  const pieces = plan.flatMap((chunk) => chunk.body);
  const roundTrip = plan.flatMap((chunk) =>
    validateChunk(
      {
        overall_summary: "离线结构检查",
        tags: [],
        chapters: [
          {
            title: "原文映射",
            summary: "仅检查程序映射，不评价模型准确性",
            start_time: chunk.from,
            end_time: chunk.to,
            key_points: chunk.body.map((source) => ({
              text: source.content,
              timestamp: source.from,
              source_ids: [source.id],
            })),
          },
        ],
      },
      chunk.from,
      chunk.to,
      chunk,
      true,
    ).chapters.flatMap((chapter) => chapter.key_points),
  );
  return {
    id: fixture.id,
    chunks: plan.length,
    sourceSegments: fixture.segments.length,
    bodyComplete:
      pieces.map((s) => s.content).join("") ===
      fixture.segments.map((s) => s.content).join(""),
    uniqueSourceIds: new Set(pieces.map((s) => s.id)).size === pieces.length,
    referenceRoundTripValid: roundTrip.every(
      (point, i) =>
        point.evidence?.status === "valid" &&
        point.evidence.sources[0].content === pieces[i].content,
    ),
    timestampsMatchSources: roundTrip.every(
      (point, i) =>
        point.timestamp === pieces[i].from &&
        fixture.allowedTimeRanges.some(
          ([from, to]) => point.timestamp >= from && point.timestamp <= to,
        ),
    ),
    maximumInputChars: Math.max(
      ...plan.map((chunk) => renderChunk(chunk).length),
    ),
    minimumBaseCalls: plan.length + (plan.length > 1 ? 1 : 0),
  };
}
export function measureResult(fixture: QualityFixture, result: SummaryResult) {
  const chapters: Chapter[] = [];
  const visit = (chapter: Chapter) => {
    chapters.push(chapter);
    chapter.sub_chapters?.forEach(visit);
  };
  result.chapters.forEach(visit);
  const points = chapters.flatMap((chapter) => chapter.key_points);
  // Exclude quoted evidence and archived originals: they are inputs, not summary claims.
  const claims = [
    result.overall_summary,
    ...chapters.flatMap((c) => [
      c.title,
      c.summary,
      ...c.key_points.map((p) => p.text),
    ]),
  ].join("\n");
  const sources = new Map(
    createChunkPlan(fixture.segments, fixture.chunkChars)
      .flatMap((c) => c.body)
      .map((s) => [s.id, s]),
  );
  let invalidEvidence = 0,
    timestampsOutsideSource = 0;
  const timestampDeviations: Array<{ timestamp: number; seconds: number }> = [];
  for (const point of points) {
    const evidence = point.evidence;
    if (
      !evidence ||
      evidence.status !== "valid" ||
      !evidence.sources.length ||
      evidence.sources.some((s) => {
        const source = sources.get(s.id);
        return (
          !source ||
          source.from !== s.from ||
          source.to !== s.to ||
          !source.content.endsWith(s.content)
        );
      })
    )
      invalidEvidence++;
    const allowed =
      evidence?.status === "valid" && evidence.sources.length
        ? evidence.sources.map((s) => [s.from, s.to])
        : fixture.allowedTimeRanges;
    const distance = Math.min(
      ...allowed.map(([from, to]) =>
        Math.max(from - point.timestamp, point.timestamp - to, 0),
      ),
    );
    if (
      !fixture.allowedTimeRanges.some(
        ([from, to]) => point.timestamp >= from && point.timestamp <= to,
      ) ||
      distance > 0
    ) {
      timestampsOutsideSource++;
      timestampDeviations.push({
        timestamp: point.timestamp,
        seconds: distance,
      });
    }
  }
  return {
    keyPoints: points.length,
    invalidEvidence,
    timestampsOutsideSource,
    timestampDeviations,
    missingFactCandidates: fixture.requiredFacts
      .filter((fact) => !new RegExp(fact.pattern, "u").test(claims))
      .map((fact) => fact.description),
    incorrectClaimCandidates: fixture.forbiddenClaims
      .filter((fact) => new RegExp(fact.pattern, "u").test(claims))
      .map((fact) => fact.description),
    manualReview: {
      factOmissions: null,
      incorrectClaims: null,
      timestampErrors: null,
      notes: "词项匹配仅用于筛查；须对照字幕人工确认语义，不能作为事实准确率。",
    },
  };
}
