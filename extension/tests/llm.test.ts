import { afterEach, describe, it, expect, vi } from "vitest";
import { callLLM } from "../src/services/llm";
const config = {
  apiKey: "do-not-log",
  model: "test",
  baseUrl: "https://example.test",
  maxTokens: 4096,
  temperature: 0.3,
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("streaming API handling", () => {
  it("assembles streamed content and usage across network boundaries", async () => {
    const frames = [
      { choices: [{ delta: { content: "你" }, finish_reason: null }] },
      {
        choices: [{ delta: { content: "好" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 2 },
      },
    ];
    const text =
      frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") +
      "data: [DONE]\n\n";
    const bytes = new TextEncoder().encode(text);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(c) {
                for (let i = 0; i < bytes.length; i += 7)
                  c.enqueue(bytes.slice(i, i + 7));
                c.close();
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          ),
      ),
    );
    const r = await callLLM(
      "openai",
      [{ role: "user", content: "Hi" }],
      config,
    );
    expect(r.content).toBe("你好");
    expect(r.usage.input_tokens).toBe(12);
  });
  it("rejects truncated or unfinished output without automatic retry", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              { message: { content: "partial" }, finish_reason: "length" },
            ],
          }),
          { headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(callLLM("openai", [], config)).rejects.toThrow("截断");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("does not expose authentication response bodies", async () => {
    const fetch = vi.fn(
      async () => new Response("do-not-log", { status: 401 }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(callLLM("openai", [], config)).rejects.toThrow("认证");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("retries only explicit transient statuses, at most twice", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => new Response("busy", { status: 503 }));
    vi.stubGlobal("fetch", fetch);
    const promise = expect(callLLM("openai", [], config)).rejects.toThrow(
      "不可用",
    );
    await vi.runAllTimersAsync();
    await promise;
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("propagates cancellation into an in-flight request", async () => {
    let observed: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_u, opts) => {
        observed = opts.signal;
        return new Promise((_, reject) =>
          opts.signal.addEventListener(
            "abort",
            () => reject(opts.signal.reason),
            { once: true },
          ),
        );
      }),
    );
    const c = new AbortController();
    const result = expect(
      callLLM("openai", [], { ...config, signal: c.signal }),
    ).rejects.toBeDefined();
    for (let i = 0; i < 10 && !observed; i++) await Promise.resolve();
    c.abort();
    await result;
    expect(observed?.aborted).toBe(true);
  });
});
