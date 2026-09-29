import type { KeyPoint } from "../shared/types/api";
import type { PlannedChunk } from "../shared/types/video";

export function bindEvidence(
  ids: unknown,
  timestamp: number,
  chunk: PlannedChunk,
): NonNullable<KeyPoint["evidence"]> {
  const invalid: NonNullable<KeyPoint["evidence"]> = {
    status: "invalid",
    sources: [],
  };
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > 8 ||
    ids.some((id) => typeof id !== "string")
  )
    return invalid;
  const unique = [...new Set<string>(ids)];
  const sources = new Map(
    [...chunk.context, ...chunk.body].map((s) => [s.id, s]),
  );
  if (unique.some((id) => !sources.has(id))) return invalid;
  // A point must be grounded in this chunk's body, not merely repeated context.
  if (
    !chunk.body.some(
      (s) => unique.includes(s.id) && timestamp >= s.from && timestamp <= s.to,
    )
  )
    return invalid;
  return {
    status: "valid",
    sources: unique.map((id) => structuredClone(sources.get(id)!)),
  };
}
