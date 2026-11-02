export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}
export interface LLMConfig {
  apiKey: string;
  model: string;
  baseUrl?: string;
  maxTokens: number;
  temperature: number;
  signal?: AbortSignal;
  onAttempt?: () => Promise<void>;
  maxRetries?: number;
  extraParams?: Record<string, any>;
}
export interface LLMResponse {
  content: string;
  model: string;
  usage: { input_tokens: number; output_tokens: number };
  finishReason: string;
}
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function abortableDelay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", abort, { once: true });
  });
}
export function combinedSignal(signal: AbortSignal | undefined, ms: number) {
  return signal
    ? AbortSignal.any([signal, AbortSignal.timeout(ms)])
    : AbortSignal.timeout(ms);
}
function errorText(status: number) {
  if (status === 401 || status === 403)
    return "接口认证或访问权限失败，请检查密钥和域名权限";
  if (status === 429) return "接口限流，请稍后重试";
  if (status >= 500) return "模型服务暂时不可用";
  if (status === 400 || status === 413)
    return "请求被拒绝，请检查模型、上下文容量和输出上限";
  return "接口请求失败";
}
function parsePayload(text: string) {
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error();
    return value;
  } catch {
    // JSON parser errors can embed the remote body, including echoed secrets.
    throw new Error("模型接口响应格式无效，请检查接口兼容性后手动重试");
  }
}
async function request(
  provider: string,
  messages: LLMMessage[],
  c: LLMConfig,
  format?: "openai" | "anthropic" | "ollama",
): Promise<LLMResponse> {
  const kind =
    format ||
    (provider === "claude"
      ? "anthropic"
      : provider === "ollama"
        ? "ollama"
        : "openai");
  const urls: Record<string, string> = {
    anthropic: "https://api.anthropic.com",
    openai:
      provider === "deepseek"
        ? "https://api.deepseek.com/v1"
        : "https://api.openai.com/v1",
    ollama: "http://localhost:11434",
  };
  const base = (c.baseUrl || urls[kind]).replace(/\/+$/, "");
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  let path: string, body: object;
  if (kind === "anthropic") {
    headers["x-api-key"] = c.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    path = "/v1/messages";
    body = {
      model: c.model,
      max_tokens: c.maxTokens,
      temperature: c.temperature,
      stream: true,
      system: messages
        .filter((m) => m.role === "system")
        .map((m) => m.content)
        .join("\n"),
      messages: messages.filter((m) => m.role !== "system"),
      ...(c.extraParams || {}),
    };
  } else if (kind === "ollama") {
    path = "/api/chat";
    body = {
      model: c.model,
      messages,
      stream: true,
      options: { num_predict: c.maxTokens, temperature: c.temperature },
      ...(c.extraParams || {}),
    };
  } else {
    if (c.apiKey) headers.Authorization = `Bearer ${c.apiKey}`;
    path = "/chat/completions";
    body = {
      model: c.model,
      messages,
      stream: true,
      max_tokens: c.maxTokens,
      temperature: c.temperature,
      ...(provider === "openai"
        ? { stream_options: { include_usage: true } }
        : {}),
      ...(c.extraParams || {}),
    };
  }
  const headerController = new AbortController();
  const headerTimer = setTimeout(
    () =>
      headerController.abort(
        new DOMException("等待接口响应超时", "TimeoutError"),
      ),
    25000,
  );
  let response: Response;
  try {
    response = await fetch(base + path, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.any([
        combinedSignal(c.signal, 300000),
        headerController.signal,
      ]),
    });
  } finally {
    clearTimeout(headerTimer);
  }
  if (!response.ok) {
    const text = await response.text();
    const contextError =
      response.status === 400 &&
      /context|token.*limit|maximum.*length/i.test(text);
    // Remote bodies may echo credentials; never persist or display them.
    throw new ApiError(
      response.status,
      contextError
        ? "上下文超限，请调低分块字符上限或输出上限"
        : `${errorText(response.status)} (${response.status})`,
    );
  }
  const result: LLMResponse = {
    content: "",
    model: c.model,
    usage: { input_tokens: 0, output_tokens: 0 },
    finishReason: "",
  };
  const consume = (d: any) => {
    if (d.error || d.type === "error")
      throw new Error("模型流返回错误，请手动重试");
    if (d.model) result.model = d.model;
    if (kind === "anthropic") {
      if (d.type === "content_block_delta")
        result.content += d.delta?.text || "";
      if (d.type === "content_block_start")
        result.content += d.content_block?.text || "";
      if (Array.isArray(d.content))
        result.content += d.content
          .filter((v: any) => v.type === "text")
          .map((v: any) => v.text)
          .join("");
      result.finishReason =
        d.delta?.stop_reason || d.stop_reason || result.finishReason;
      result.usage.input_tokens =
        d.message?.usage?.input_tokens ??
        d.usage?.input_tokens ??
        result.usage.input_tokens;
      result.usage.output_tokens =
        d.usage?.output_tokens ?? result.usage.output_tokens;
    } else if (kind === "ollama") {
      result.content += d.message?.content || "";
      if (d.done) result.finishReason = d.done_reason || "stop";
      result.usage.input_tokens =
        d.prompt_eval_count ?? result.usage.input_tokens;
      result.usage.output_tokens = d.eval_count ?? result.usage.output_tokens;
    } else {
      const choice = d.choices?.[0];
      result.content +=
        choice?.delta?.content || choice?.message?.content || "";
      result.finishReason = choice?.finish_reason || result.finishReason;
      result.usage.input_tokens =
        d.usage?.prompt_tokens ?? result.usage.input_tokens;
      result.usage.output_tokens =
        d.usage?.completion_tokens ?? result.usage.output_tokens;
    }
  };
  if (
    response.headers.get("content-type")?.includes("application/json") &&
    kind !== "ollama"
  )
    consume(parsePayload(await response.text()));
  else {
    const reader = response.body?.getReader();
    if (!reader) throw new Error("接口返回空响应");
    const decoder = new TextDecoder();
    let buffer = "";
    const line = (s: string) => {
      s = s.trim();
      if (kind !== "ollama") {
        if (!s.startsWith("data:")) return;
        s = s.slice(5).trim();
      }
      if (!s || s === "[DONE]") return;
      consume(parsePayload(s));
    };
    try {
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        let end: number;
        while ((end = buffer.indexOf("\n")) >= 0) {
          line(buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
        }
        if (done) {
          if (buffer.trim()) line(buffer);
          break;
        }
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
  }
  if (["length", "max_tokens"].includes(result.finishReason))
    throw new Error("模型输出被截断，请增加输出上限或减小分块");
  if (!result.finishReason) throw new Error("模型响应意外中断，请手动恢复");
  if (!result.content.trim()) throw new Error("模型返回空内容");
  for (const field of ["input_tokens", "output_tokens"] as const) {
    const value = result.usage[field];
    result.usage[field] =
      typeof value === "number" && Number.isFinite(value) && value >= 0
        ? Math.floor(value)
        : 0;
  }
  return result;
}
let modelQueue: Promise<void> = Promise.resolve();
export async function callLLM(
  provider: string,
  messages: LLMMessage[],
  config: LLMConfig,
  format?: "openai" | "anthropic" | "ollama",
): Promise<LLMResponse> {
  const previous = modelQueue;
  let release!: () => void;
  modelQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await callWithRetry(provider, messages, config, format);
  } finally {
    release();
  }
}
async function callWithRetry(
  provider: string,
  messages: LLMMessage[],
  config: LLMConfig,
  format?: "openai" | "anthropic" | "ollama",
): Promise<LLMResponse> {
  for (let attempt = 0; ; attempt++) {
    config.signal?.throwIfAborted();
    try {
      await config.onAttempt?.();
      config.signal?.throwIfAborted();
      return await request(provider, messages, config, format);
    } catch (error) {
      if (
        attempt < (config.maxRetries ?? 2) &&
        error instanceof ApiError &&
        (error.status === 429 || [500, 502, 503, 504].includes(error.status))
      ) {
        await abortableDelay(1000 * 2 ** attempt, config.signal);
        continue;
      }
      if (error instanceof DOMException && error.name === "TimeoutError")
        throw new Error("网络超时；请求可能已计费，请手动恢复");
      if (error instanceof TypeError)
        throw new Error("网络连接失败，请检查接口地址、域名权限或本地服务");
      throw error;
    }
  }
}
export async function validateProvider(
  apiFormat: "openai" | "anthropic" | "ollama",
  config: LLMConfig,
) {
  try {
    await callLLM(
      "custom",
      [{ role: "user", content: "Reply OK" }],
      { ...config, maxTokens: 32 },
      apiFormat,
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "验证失败" };
  }
}
