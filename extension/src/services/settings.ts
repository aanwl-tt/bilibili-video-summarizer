import type { ExtensionSettings } from "../shared/types/settings";
import type { TaskConfig } from "../shared/types/task";
import { BUILTIN_PROVIDERS } from "../shared/constants/providers";

export const defaults: ExtensionSettings = {
  activeProvider: "claude",
  activeModel: "claude-sonnet-4-6",
  defaultDepth: "full_notes",
  customProviders: [],
  autoSummarize: false,
  reviewEnabled: false,
  reviewBudget: 3,
  providers: Object.fromEntries(
    BUILTIN_PROVIDERS.map((p) => [
      p.name,
      {
        apiKey: "",
        defaultModel: p.models[0] || "",
        enabled: p.name === "claude",
        chunkChars: 12000,
        maxTokens: 4096,
        modelsConfig: p.modelsConfig ? [...p.modelsConfig] : [],
      },
    ]),
  ),
};
export async function getSettings(): Promise<ExtensionSettings> {
  const { settings } = await chrome.storage.local.get("settings");
  return {
    ...defaults,
    ...settings,
    providers: { ...defaults.providers, ...settings?.providers },
  };
}
export function normalizeBaseUrl(input?: string, fallback: string = ""): string {
  let val = (input || "").trim();
  if (!val) {
    val = (fallback || "").trim();
  }
  if (!val) return "";
  if (!/^https?:\/\//i.test(val)) {
    if (val.startsWith("localhost") || val.startsWith("127.0.0.1")) {
      val = `http://${val}`;
    } else {
      val = `https://${val}`;
    }
  }
  return val.replace(/\/+$/, "");
}

export function snapshot(s: ExtensionSettings): TaskConfig {
  const p = s.providers[s.activeProvider];
  if (!p || !s.activeModel.trim()) throw new Error("请先配置提供商和模型");
  const custom = s.customProviders.find((p) => p.name === s.activeProvider);
  const urls: Record<string, string> = {
    claude: "https://api.anthropic.com",
    openai: "https://api.openai.com/v1",
    deepseek: "https://api.deepseek.com/v1",
    ollama: "http://localhost:11434",
    openrouter: "https://openrouter.ai/api/v1",
    moonshot: "https://api.moonshot.cn/v1",
    siliconflow: "https://api.siliconflow.cn/v1",
    volcengine: "https://ark.cn-beijing.volces.com/api/v3",
  };
  const baseUrl = normalizeBaseUrl(p.baseUrl, urls[s.activeProvider] || "");
  if (!baseUrl) throw new Error("缺少 Base URL 接口地址");
  const url = new URL(baseUrl);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("接口地址必须是无凭据、无查询参数的 HTTP(S) URL");
  const modelConfig = p.modelsConfig?.find((m) => m.id === s.activeModel);
  const chunkChars = p.chunkChars ?? 12000,
    maxTokens = modelConfig?.maxTokens ?? p.maxTokens ?? 4096;
  if (!Number.isInteger(chunkChars) || chunkChars < 1000 || chunkChars > 12000)
    throw new Error("分块字符上限必须为 1000–12000");
  if (!Number.isInteger(maxTokens) || maxTokens < 256 || maxTokens > 16000)
    throw new Error("输出上限必须为 256–16000 tokens");
  const reviewBudget = s.reviewBudget ?? 3;
  if (s.reviewEnabled !== undefined && typeof s.reviewEnabled !== "boolean")
    throw new Error("复核开关格式无效");
  if (!Number.isInteger(reviewBudget) || reviewBudget < 1 || reviewBudget > 20)
    throw new Error("额外调用预算必须为 1–20 次");
  let extraParams: Record<string, any> | undefined;
  if (modelConfig?.reasoningParams?.trim()) {
    try {
      extraParams = JSON.parse(modelConfig.reasoningParams);
    } catch {
      // ignore JSON parse error in snapshot
    }
  }
  return {
    provider: s.activeProvider,
    displayName: p.displayName || custom?.displayName || s.activeProvider,
    baseUrl,
    apiFormat:
      p.apiFormat ||
      custom?.apiFormat ||
      (s.activeProvider === "claude"
        ? "anthropic"
        : s.activeProvider === "ollama"
          ? "ollama"
          : "openai"),
    model: s.activeModel,
    depth: s.defaultDepth,
    chunkChars,
    maxTokens,
    extraParams,
    promptVersion: 4,
    strategyVersion: 3,
    reviewEnabled: s.reviewEnabled ?? false,
    reviewBudget,
    reviewVersion: 1,
  };
}
