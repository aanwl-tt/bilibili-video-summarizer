import { expect, it } from "vitest";
import {
  createChunkPlan,
  renderChunk,
  renderSources,
} from "../src/services/chunks";
import { validateChunk } from "../src/services/schema";
import { bindEvidence } from "../src/services/evidence";

it.each([100, 1000, 12000])(
  "preserves every body character and bounds context and total input (%s)",
  (limit) => {
    const segments = [
      {
        from: 100,
        to: 120,
        content: "条件成立。😀数字是12而非21！".repeat(700),
      },
      { from: 130, to: 160, content: "结尾内容".repeat(400) },
    ];
    const plan = createChunkPlan(segments, limit);
    expect(
      plan
        .flatMap((c) => c.body)
        .map((s) => s.content)
        .join(""),
    ).toBe(segments.map((s) => s.content).join(""));
    const ids = plan.flatMap((c) => c.body.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(plan).toEqual(createChunkPlan(segments, limit));
    for (const chunk of plan) {
      expect(renderChunk(chunk).length).toBeLessThanOrEqual(limit);
      expect(renderSources(chunk.context).length).toBeLessThanOrEqual(
        Math.min(600, Math.floor(limit / 10)),
      );
      expect(chunk.body.length).toBeGreaterThan(0);
      expect(
        chunk.body.every(
          (s) => !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(s.content),
        ),
      ).toBe(true);
    }
  },
);

it("attaches bounded preceding context without changing body ownership", () => {
  const plan = createChunkPlan(
    [
      { from: 0, to: 10, content: "只有条件成立，".repeat(100) },
      { from: 10, to: 20, content: "才会产生结果。".repeat(100) },
    ],
    1000,
  );
  expect(plan).toHaveLength(2);
  expect(plan[1].context.length).toBeGreaterThan(0);
  expect(plan[1].context[0].id).toBe(plan[0].body[0].id);
  expect(plan[1].body[0].id).not.toBe(plan[1].context[0].id);
});

const chunk = {
  from: 10,
  to: 30,
  body: [
    { id: "s2", from: 10, to: 20, content: "数字是12而非21" },
    { id: "s3", from: 25, to: 30, content: "仅在条件成立时" },
  ],
  context: [{ id: "s1", from: 0, to: 9, content: "前文" }],
};
const output = (ids: unknown, timestamp = 12) => ({
  overall_summary: "概括",
  tags: [],
  chapters: [
    {
      title: "结论",
      summary: "有条件的结论",
      start_time: 10,
      end_time: 30,
      key_points: [
        {
          text: "数字为12",
          timestamp,
          source_ids: ids,
          evidence: { status: "valid", sources: [{ content: "伪造原文" }] },
        },
      ],
    },
  ],
});

it("derives evidence from source data and never trusts generated quotations", () => {
  const parsed = validateChunk(output(["s2"]), 10, 30, chunk);
  expect(parsed.chapters[0].key_points[0].evidence).toEqual({
    status: "valid",
    sources: [chunk.body[0]],
  });
  chunk.body[0].content = "原文随后变化";
  expect(parsed.chapters[0].key_points[0].evidence!.sources[0].content).toBe(
    "数字是12而非21",
  );
  chunk.body[0].content = "数字是12而非21";
});

it.each([undefined, [], ["invented"], ["s1"], ["s2", "invented"], [12]])(
  "marks missing or invalid references without fabricated evidence (%j)",
  (ids) => {
    expect(bindEvidence(ids, 12, chunk)).toEqual({
      status: "invalid",
      sources: [],
    });
    expect(
      validateChunk(output(ids), 10, 30, chunk).chapters[0].key_points[0]
        .evidence?.status,
    ).toBe("invalid");
  },
);

it("rejects correction references in subtitle gaps or outside the cited body", () => {
  expect(() => validateChunk(output(["s2"], 23), 10, 30, chunk, true)).toThrow(
    "引用",
  );
  expect(() => validateChunk(output(["s1"]), 10, 30, chunk, true)).toThrow(
    "引用",
  );
  expect(
    validateChunk(output(["s2"]), 10, 30, chunk, true).chapters,
  ).toHaveLength(1);
});
