import type { ProviderInfo } from "./api";

export interface ModelItemConfig {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  smartConfig?: boolean;
  capabilities?: {
    structuredOutput?: boolean;
    webSearch?: boolean;
    systemMessage?: boolean;
  };
  reasoningLevels?: string[];
  reasoningParams?: string; // JSON 编辑文本域内容，透传至请求 payload
  enabled?: boolean;
}

export interface ProviderConfig {
  id?: string;
  displayName?: string;
  chunkChars?: number;
  maxTokens?: number;
  apiKey: string;
  baseUrl?: string;
  apiFormat?: "openai" | "anthropic" | "ollama";
  defaultModel: string;
  enabled: boolean;
  modelsConfig?: ModelItemConfig[];
}

export interface ExtensionSettings {
  providers: Record<string, ProviderConfig>;
  activeProvider: string;
  activeModel: string;
  defaultDepth: "full_notes" | "brief" | "key_points";
  customProviders: ProviderInfo[];
  autoSummarize?: boolean;
  reviewEnabled?: boolean;
  reviewBudget?: number;
}
