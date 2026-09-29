import type {
  SubtitleSegment,
  SourceSegment,
  PlannedChunk,
} from "../shared/types/video";

const CONTEXT_LABEL = "前文（仅用于理解，不要重复总结）：";
const BODY_LABEL = "本次正文：";
export const renderSource = (s: SourceSegment) =>
  `[${s.id} ${s.from}-${s.to}秒] ${s.content}`;
export const renderSources = (segments: SourceSegment[]) =>
  segments.map(renderSource).join("\n");
export const renderChunk = (chunk: Pick<PlannedChunk, "context" | "body">) =>
  `${CONTEXT_LABEL}\n${renderSources(chunk.context)}\n${BODY_LABEL}\n${renderSources(chunk.body)}`;

function cutAtSentence(text: string, capacity: number) {
  const matches = [...text.slice(0, capacity).matchAll(/[。！？.!?；;]\s*/g)];
  const last = matches[matches.length - 1];
  let cut =
    last && last.index! >= capacity * 0.5
      ? last.index! + last[0].length
      : capacity;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut--;
  return cut;
}

export function createChunkPlan(
  segments: SubtitleSegment[],
  limit: number,
): PlannedChunk[] {
  if (!Number.isInteger(limit) || limit < 100) throw new Error("分块上限过小");
  const contextLimit = Math.min(600, Math.floor(limit * 0.1));
  const bodyLimit =
    limit - contextLimit - renderChunk({ context: [], body: [] }).length;
  const pieces: SourceSegment[] = [];
  segments.forEach((segment, index) => {
    if (
      typeof segment.content !== "string" ||
      !Number.isFinite(segment.from) ||
      !Number.isFinite(segment.to) ||
      segment.from < 0 ||
      segment.to < segment.from
    )
      throw new Error("字幕内容或时间戳格式无效");
    const base = `s${index + 1}`;
    if (!segment.content) return;
    if (renderSource({ ...segment, id: base }).length <= bodyLimit) {
      pieces.push({ ...segment, id: base });
      return;
    }
    let text = segment.content,
      part = 1;
    while (text) {
      const id = `${base}.${part++}`;
      const capacity =
        bodyLimit - renderSource({ ...segment, id, content: "" }).length;
      if (capacity < 2) throw new Error("分块上限不足以容纳字幕时间戳");
      const cut =
        text.length > capacity ? cutAtSentence(text, capacity) : text.length;
      pieces.push({ ...segment, id, content: text.slice(0, cut) });
      text = text.slice(cut);
    }
  });
  const plan: PlannedChunk[] = [];
  let offset = 0;
  while (offset < pieces.length) {
    const body: SourceSegment[] = [];
    let size = 0;
    while (offset < pieces.length) {
      const next = pieces[offset],
        previous = body[body.length - 1];
      const length = renderSource(next).length + (body.length ? 1 : 0);
      if (
        body.length &&
        (size + length > bodyLimit ||
          (size >= bodyLimit * 0.8 &&
            (next.from - previous.to >= 2 ||
              /[。！？.!?]\s*$/.test(previous.content))))
      )
        break;
      body.push(next);
      size += length;
      offset++;
    }
    const context: SourceSegment[] = [];
    const previousBody = plan[plan.length - 1]?.body || [];
    for (let i = previousBody.length - 1; i >= 0; i--) {
      const source = previousBody[i];
      const remaining =
        contextLimit - renderSources(context).length - (context.length ? 1 : 0);
      const capacity =
        remaining - renderSource({ ...source, content: "" }).length;
      if (capacity <= 0) break;
      let tail = source.content.slice(-capacity);
      if (/^[\uDC00-\uDFFF]/.test(tail)) tail = tail.slice(1);
      if (tail) context.unshift({ ...source, content: tail });
      if (tail.length < source.content.length) break;
    }
    plan.push({
      body,
      context,
      from: Math.min(...body.map((s) => s.from)),
      to: Math.max(...body.map((s) => s.to)),
    });
  }
  return plan;
}
