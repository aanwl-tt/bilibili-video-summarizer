import type { VideoMetadata, SubtitleSegment, PlannedChunk } from "./video";
import type { SummaryResult, Chapter } from "./api";
import type { ExtensionSettings } from "./settings";
import type { ReviewReport } from "./review";

export type TaskStatus =
  | "queued"
  | "fetching"
  | "chunking"
  | "reviewing"
  | "repairing"
  | "merging"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";
export interface TaskConfig {
  provider: string;
  displayName: string;
  baseUrl: string;
  apiFormat?: "openai" | "anthropic" | "ollama";
  model: string;
  depth: ExtensionSettings["defaultDepth"];
  chunkChars: number;
  maxTokens: number;
  extraParams?: Record<string, any>;
  promptVersion: number;
  strategyVersion: number;
  reviewEnabled?: boolean;
  reviewBudget?: number;
  reviewVersion?: number;
}
export interface ChunkResult {
  chapters: Chapter[];
  overall_summary: string;
  tags: string[];
}
export interface SummaryTask {
  review?: ReviewReport;
  revision?: number;
  fromCache?: boolean;
  id: string;
  cacheKey: string;
  video: VideoMetadata;
  config: TaskConfig;
  status: TaskStatus;
  priority: number;
  createdAt: number;
  updatedAt: number;
  segments?: SubtitleSegment[];
  plan?: PlannedChunk[];
  subtitleCount?: number;
  chunks: ChunkResult[];
  merges: Record<string, { overall_summary: string; tags: string[] }>;
  totalChunks: number;
  calls: number;
  estimatedCalls: number;
  inputTokens: number;
  outputTokens: number;
  coveredUntil: number;
  result?: SummaryResult;
  error?: string;
  storageError?: boolean;
}
export const isActive = (s: TaskStatus) =>
  [
    "queued",
    "fetching",
    "chunking",
    "reviewing",
    "repairing",
    "merging",
  ].includes(s);
export const videoKey = (v: Pick<VideoMetadata, "bvid" | "cid">) =>
  `${v.bvid}:${v.cid}`;
export const cacheKey = (v: VideoMetadata, c: TaskConfig) =>
  JSON.stringify([
    videoKey(v),
    c.provider,
    c.baseUrl,
    c.apiFormat,
    c.model,
    c.depth,
    c.chunkChars,
    c.maxTokens,
    c.promptVersion,
    c.strategyVersion,
    ...(c.reviewEnabled
      ? [true, c.reviewBudget ?? 3, c.reviewVersion ?? 1]
      : []),
  ]);
export function matchesTask(
  video: VideoMetadata | null,
  task: SummaryTask | null,
  id?: string,
) {
  return (
    !!video &&
    !!task &&
    videoKey(video) === videoKey(task.video) &&
    (!id || task.id === id)
  );
}
