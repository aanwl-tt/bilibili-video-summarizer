import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  validateFixtures,
  inspectFixture,
  measureResult,
} from "../src/services/evaluation";
import { createChunkPlan, renderChunk } from "../src/services/chunks";
import { validateChunk } from "../src/services/schema";
import type { SummaryResult } from "../src/shared/types/api";

const fixtures = validateFixtures(
  JSON.parse(
    readFileSync(new URL("../quality/fixtures.json", import.meta.url), "utf8"),
  ),
);

it("contains eight fixed cases with fact, forbidden-claim and time rubrics", () => {
  expect(fixtures).toHaveLength(8);
  for (const fixture of fixtures) {
    expect(fixture.requiredFacts.length).toBeGreaterThan(0);
    expect(fixture.forbiddenClaims.length).toBeGreaterThan(0);
    expect(fixture.allowedTimeRanges.length).toBeGreaterThan(0);
  }
  expect(
    inspectFixture(fixtures.find((f) => f.id === "long")!).chunks,
  ).toBeGreaterThan(3);
});

it.each(fixtures)(
  "checks source coverage, references and times offline: $id",
  (fixture) => {
    const inspected = inspectFixture(fixture);
    expect(inspected.bodyComplete).toBe(true);
    expect(inspected.uniqueSourceIds).toBe(true);
    const plan = createChunkPlan(fixture.segments, fixture.chunkChars);
    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
    const chapters = plan.flatMap((chunk) => {
      expect(renderChunk(chunk).length).toBeLessThanOrEqual(fixture.chunkChars);
      return validateChunk(
        {
          overall_summary: "离线结构样例",
          tags: [],
          chapters: [
            {
              title: "原文要点",
              summary: "离线引用校验，不评价模型语义",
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
      ).chapters;
    });
    const measured = measureResult(fixture, {
      overall_summary: "离线样例",
      chapters,
    } as SummaryResult);
    expect(measured.invalidEvidence).toBe(0);
    expect(measured.timestampsOutsideSource).toBe(0);
  },
);

it("flags invented quotes and timestamp errors without counting evidence as claims", () => {
  const fixture = {
    ...fixtures[0],
    requiredFacts: [{ description: "必需事实", pattern: "必需事实" }],
    forbiddenClaims: [{ description: "错误结论", pattern: "错误结论" }],
  };
  const source = createChunkPlan(fixture.segments, fixture.chunkChars)[0]
    .body[0];
  const result = {
    overall_summary: "错误结论",
    chapters: [
      {
        title: "章节",
        summary: "说明",
        start_time: 0,
        end_time: 1,
        key_points: [
          {
            text: "要点",
            timestamp: 99999,
            evidence: {
              status: "valid",
              sources: [{ ...source, content: "必需事实" }],
            },
          },
        ],
      },
    ],
  } as SummaryResult;
  const measured = measureResult(fixture, result);
  expect(measured.invalidEvidence).toBe(1);
  expect(measured.timestampsOutsideSource).toBe(1);
  expect(measured.missingFactCandidates).toEqual(["必需事实"]);
  expect(measured.incorrectClaimCandidates).toEqual(["错误结论"]);
  expect(measured.manualReview.incorrectClaims).toBeNull();
});

it("rejects duplicated case identities and invalid rubrics", () => {
  expect(() => validateFixtures([fixtures[0], fixtures[0]])).toThrow();
  expect(() =>
    validateFixtures([
      { ...fixtures[0], requiredFacts: [{ description: "bad", pattern: "[" }] },
    ]),
  ).toThrow();
});
