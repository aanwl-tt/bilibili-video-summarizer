import type { ChunkResult } from "./task";

export type ReviewIssueKind =
  | "unsupported"
  | "number"
  | "condition"
  | "omission"
  | "other";
export interface ReviewIssue {
  kind: ReviewIssueKind;
  target: string;
  description: string;
  source_ids: string[];
}
export interface ChunkReview {
  chunkIndex: number;
  status:
    | "pending"
    | "in_flight"
    | "checked"
    | "failed"
    | "interrupted"
    | "skipped";
  issues: ReviewIssue[];
  repair?:
    | "in_flight"
    | "corrected"
    | "failed"
    | "interrupted"
    | "budget_exhausted";
  original?: ChunkResult;
  error?: string;
  repairError?: string;
}
export interface ReviewReport {
  enabled: boolean;
  budget: number;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  totalChunks: number;
  entries: ChunkReview[];
}
export function interruptReview(report?: ReviewReport) {
  for (const entry of report?.entries || []) {
    if (entry.status === "in_flight") {
      entry.status = "interrupted";
      entry.error = "复核请求已发送但结果未知，恢复时不会自动重发。";
    }
    if (entry.repair === "in_flight") {
      entry.repair = "interrupted";
      entry.repairError = "修正请求已发送但结果未知，已保留原文，不自动重发。";
    }
  }
}
