import React, { useState, useEffect, useMemo } from "react";
import type {
  ExtensionSettings,
  ProviderConfig,
  ModelItemConfig,
} from "../../shared/types/settings";
import type { ProviderInfo } from "../../shared/types/api";
import {
  BUILTIN_PROVIDERS,
  createDefaultModelConfig,
} from "../../shared/constants/providers";
import ModelConfigModal from "./ModelConfigModal";

interface Props {
  settings: ExtensionSettings;
  onSave: (settings: ExtensionSettings) => void;
  showToast?: (msg: string) => void;
}

const DEPTH_OPTIONS = [
  { value: "full_notes" as const, label: "完整笔记" },
  { value: "brief" as const, label: "简洁摘要" },
  { value: "key_points" as const, label: "关键点" },
];

function ensureProviderModels(
  provider: ProviderInfo,
  config?: ProviderConfig,
): ModelItemConfig[] {
  if (config?.modelsConfig && config.modelsConfig.length > 0) {
    return config.modelsConfig;
  }
  if (provider.modelsConfig && provider.modelsConfig.length > 0) {
    return provider.modelsConfig.map((m) => ({ ...m }));
  }
  if (provider.models && provider.models.length > 0) {
    return provider.models.map((m) => createDefaultModelConfig(m));
  }
  return [];
}

export default function SettingsPanel({ settings, onSave, showToast }: Props) {
  const [local, setLocal] = useState<ExtensionSettings>(() => {
    const s = { ...settings, customProviders: settings.customProviders || [] };
    // Ensure all providers have modelsConfig hydrated
    const all = [...BUILTIN_PROVIDERS, ...(s.customProviders || [])];
    const updatedProviders = { ...s.providers };
    for (const p of all) {
      const cfg = updatedProviders[p.name];
      const modelsConfig = ensureProviderModels(p, cfg);
      updatedProviders[p.name] = {
        apiKey: cfg?.apiKey || "",
        baseUrl: cfg?.baseUrl,
        defaultModel: cfg?.defaultModel || modelsConfig[0]?.id || "",
        enabled: cfg?.enabled ?? true,
        chunkChars: cfg?.chunkChars ?? 12000,
        maxTokens: cfg?.maxTokens ?? 4096,
        modelsConfig,
      };
    }
    return { ...s, providers: updatedProviders };
  });

  // Selected tab: provider name or "global_preferences"
  const [selectedTab, setSelectedTab] = useState<string>(
    settings.activeProvider || "claude",
  );

  // Mobile navigation state: "list" or "detail"
  const [mobileView, setMobileView] = useState<"list" | "detail">("detail");
  const [windowWidth, setWindowWidth] = useState(
    typeof window !== "undefined" ? window.innerWidth : 600,
  );

  // Model modal state
  const [editingModel, setEditingModel] = useState<ModelItemConfig | null>(null);
  const [isModelModalOpen, setIsModelModalOpen] = useState(false);

  // Add custom provider modal state
  const [showAddProviderModal, setShowAddProviderModal] = useState(false);
  const [newCustomProvider, setNewCustomProvider] = useState({
    name: "",
    apiFormat: "openai" as "openai" | "anthropic",
    baseUrl: "",
    apiKey: "",
    modelId: "",
  });

  // Password visibility
  const [showApiKey, setShowApiKey] = useState(false);

  // Latency test state: modelId -> { status: "testing" | "success" | "error", message: string }
  const [testStatus, setTestStatus] = useState<
    Record<string, { status: "testing" | "success" | "error"; message: string }>
  >({});

  // Responsive resize
  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const isWide = windowWidth >= 520;

  const allProviders = useMemo(() => {
    return [...BUILTIN_PROVIDERS, ...(local.customProviders || [])];
  }, [local.customProviders]);

  const currentProviderInfo = useMemo(() => {
    return (
      allProviders.find((p) => p.name === selectedTab) ||
      allProviders[0] ||
      BUILTIN_PROVIDERS[0]
    );
  }, [allProviders, selectedTab]);

  const currentProviderConfig = useMemo(() => {
    return (
      local.providers[currentProviderInfo.name] || {
        apiKey: "",
        baseUrl: undefined,
        defaultModel: currentProviderInfo.models[0] || "",
        enabled: true,
        chunkChars: 12000,
        maxTokens: 4096,
        modelsConfig: ensureProviderModels(currentProviderInfo),
      }
    );
  }, [local.providers, currentProviderInfo]);

  const updateProviderConfig = (
    providerName: string,
    partial: Partial<ProviderConfig>,
  ) => {
    setLocal((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [providerName]: {
          ...prev.providers[providerName],
          ...partial,
        },
      },
    }));
  };

  // Provider status determination for dots
  const getProviderStatus = (
    info: ProviderInfo,
  ): "green" | "orange" | "gray" => {
    const cfg = local.providers[info.name];
    if (!cfg || !cfg.enabled) return "gray";
    if (info.needsApiKey && !cfg.apiKey.trim()) return "orange";
    if (info.needsBaseUrl && !cfg.baseUrl?.trim()) return "orange";
    return "green";
  };

  // Test individual model connectivity
  const handleTestModel = (model: ModelItemConfig) => {
    const pInfo = currentProviderInfo;
    const pCfg = currentProviderConfig;
    const defaultUrls: Record<string, string> = {
      claude: "https://api.anthropic.com",
      openai: "https://api.openai.com/v1",
      deepseek: "https://api.deepseek.com/v1",
      ollama: "http://localhost:11434",
    };
    const baseUrl = pCfg.baseUrl || defaultUrls[pInfo.name] || "";

    if (pInfo.needsApiKey && !pCfg.apiKey) {
      setTestStatus((prev) => ({
        ...prev,
        [model.id]: { status: "error", message: "请先填写 API Key" },
      }));
      return;
    }

    if (!baseUrl) {
      setTestStatus((prev) => ({
        ...prev,
        [model.id]: { status: "error", message: "请先填写 Base URL" },
      }));
      return;
    }

    let extraParams: Record<string, any> | undefined;
    if (model.reasoningParams?.trim()) {
      try {
        extraParams = JSON.parse(model.reasoningParams);
      } catch {
        // ignore
      }
    }

    setTestStatus((prev) => ({
      ...prev,
      [model.id]: { status: "testing", message: "测试中..." },
    }));

    const startTime = Date.now();
    chrome.runtime.sendMessage(
      {
        type: "VALIDATE_PROVIDER",
        payload: {
          apiFormat: pInfo.apiFormat || (pInfo.name === "claude" ? "anthropic" : "openai"),
          apiKey: pCfg.apiKey,
          baseUrl,
          model: model.id,
          extraParams,
        },
      },
      (res: { ok: boolean; error?: string }) => {
        const latency = Date.now() - startTime;
        if (chrome.runtime.lastError) {
          setTestStatus((prev) => ({
            ...prev,
            [model.id]: { status: "error", message: "请求发送失败" },
          }));
          return;
        }
        if (res?.ok) {
          setTestStatus((prev) => ({
            ...prev,
            [model.id]: { status: "success", message: `${latency}ms` },
          }));
        } else {
          setTestStatus((prev) => ({
            ...prev,
            [model.id]: {
              status: "error",
              message: res?.error ? res.error.slice(0, 32) : "响应错误",
            },
          }));
        }
      },
    );
  };

  // Model Config Save
  const handleSaveModelConfig = (saved: ModelItemConfig) => {
    const pName = currentProviderInfo.name;
    const existingList = currentProviderConfig.modelsConfig || [];
    const index = existingList.findIndex((m) => m.id === saved.id);

    let updatedList: ModelItemConfig[];
    if (index >= 0) {
      updatedList = existingList.map((m, i) => (i === index ? saved : m));
    } else {
      updatedList = [...existingList, saved];
    }

    updateProviderConfig(pName, {
      modelsConfig: updatedList,
      defaultModel:
        local.activeProvider === pName && local.activeModel === saved.id
          ? saved.id
          : currentProviderConfig.defaultModel,
    });

    // If currently active model was edited, update activeModel too
    if (local.activeProvider === pName && local.activeModel === saved.id) {
      setLocal((prev) => ({
        ...prev,
        activeModel: saved.id,
      }));
    }

    showToast?.(`模型 ${saved.id} 配置已更新`);
  };

  // Delete model
  const handleDeleteModel = (modelId: string) => {
    const pName = currentProviderInfo.name;
    const existingList = currentProviderConfig.modelsConfig || [];
    const updatedList = existingList.filter((m) => m.id !== modelId);

    const newDefault =
      currentProviderConfig.defaultModel === modelId
        ? updatedList[0]?.id || ""
        : currentProviderConfig.defaultModel;

    updateProviderConfig(pName, {
      modelsConfig: updatedList,
      defaultModel: newDefault,
    });

    if (local.activeProvider === pName && local.activeModel === modelId) {
      setLocal((prev) => ({
        ...prev,
        activeModel: newDefault,
      }));
    }
    showToast?.("已删除模型");
  };

  // Set active model for video summarizer
  const handleSelectActiveModel = (modelId: string) => {
    setLocal((prev) => ({
      ...prev,
      activeProvider: currentProviderInfo.name,
      activeModel: modelId,
    }));
    updateProviderConfig(currentProviderInfo.name, {
      defaultModel: modelId,
    });
    showToast?.(`已选择 ${modelId} 作为默认总结模型`);
  };

  // Add Custom Provider
  const handleAddCustomProvider = () => {
    if (!newCustomProvider.name.trim() || !newCustomProvider.baseUrl.trim()) {
      alert("请填写供应商名称和 Base URL");
      return;
    }

    const id = `custom_${Date.now()}`;
    const initialModelId = newCustomProvider.modelId.trim() || "default-model";
    const initialModelConfig = createDefaultModelConfig(initialModelId);

    const providerInfo: ProviderInfo = {
      name: id,
      displayName: newCustomProvider.name.trim(),
      models: [initialModelId],
      needsBaseUrl: true,
      needsApiKey: true,
      apiFormat: newCustomProvider.apiFormat,
      isCustom: true,
      modelsConfig: [initialModelConfig],
    };

    setLocal((prev) => ({
      ...prev,
      customProviders: [...(prev.customProviders || []), providerInfo],
      providers: {
        ...prev.providers,
        [id]: {
          apiKey: newCustomProvider.apiKey.trim(),
          baseUrl: newCustomProvider.baseUrl.trim(),
          defaultModel: initialModelId,
          enabled: true,
          chunkChars: 12000,
          maxTokens: 4096,
          modelsConfig: [initialModelConfig],
        },
      },
      activeProvider: id,
      activeModel: initialModelId,
    }));

    setSelectedTab(id);
    setShowAddProviderModal(false);
    setNewCustomProvider({
      name: "",
      apiFormat: "openai",
      baseUrl: "",
      apiKey: "",
      modelId: "",
    });
    showToast?.("自定义供应商已添加");
  };

  // Delete Custom Provider
  const handleDeleteProvider = (name: string) => {
    if (!confirm("确定要删除此自定义供应商吗？")) return;
    const updatedCustom = (local.customProviders || []).filter(
      (p) => p.name !== name,
    );
    const { [name]: _, ...restProviders } = local.providers;
    setLocal((prev) => ({
      ...prev,
      customProviders: updatedCustom,
      providers: restProviders,
      activeProvider:
        prev.activeProvider === name ? "claude" : prev.activeProvider,
      activeModel:
        prev.activeProvider === name ? "claude-sonnet-4-6" : prev.activeModel,
    }));
    setSelectedTab("claude");
    showToast?.("已删除自定义供应商");
  };

  return (
    <div
      className="animate-fadeIn"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        color: "var(--text)",
        marginBottom: 20,
      }}
    >
      {/* Top Page Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid var(--border)",
          paddingBottom: 10,
        }}
      >
        <div>
          <h3
            style={{
              fontSize: 15,
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              gap: 6,
              margin: 0,
            }}
          >
            <span>&#9881;</span> 模型设置
          </h3>
          <p
            style={{
              fontSize: 11,
              color: "var(--text-muted)",
              margin: "3px 0 0 0",
            }}
          >
            管理模型供应商与模型参数，配置后可在总结视频时直接调用
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            onClick={() => setShowAddProviderModal(true)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: "5px 12px",
              background: "var(--bg-secondary)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              fontSize: 12,
              fontWeight: 500,
              color: "var(--text)",
              cursor: "pointer",
            }}
          >
            + 添加供应商
          </button>
        </div>
      </div>

      {/* Main Body: Two-Column layout on wide screens, drill-down on narrow */}
      <div
        style={{
          display: "flex",
          flexDirection: isWide ? "row" : "column",
          gap: 12,
          minHeight: 460,
        }}
      >
        {/* Left Column: Provider List (Hidden in narrow mobile detail mode) */}
        {(isWide || mobileView === "list") && (
          <div
            style={{
              width: isWide ? 190 : "100%",
              flexShrink: 0,
              background: "var(--bg-secondary)",
              borderRadius: 8,
              border: "1px solid var(--border)",
              padding: "8px 6px",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            {/* Built-in Providers */}
            <div>
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  color: "var(--text-muted)",
                  padding: "4px 8px",
                  textTransform: "uppercase",
                  letterSpacing: 0.5,
                }}
              >
                预设供应商
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {BUILTIN_PROVIDERS.map((p) => {
                  const status = getProviderStatus(p);
                  const isSelected = selectedTab === p.name;
                  const isCurrentActive = local.activeProvider === p.name;

                  return (
                    <div
                      key={p.name}
                      onClick={() => {
                        setSelectedTab(p.name);
                        setMobileView("detail");
                      }}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "7px 10px",
                        borderRadius: 6,
                        cursor: "pointer",
                        background: isSelected
                          ? "var(--bg-card)"
                          : "transparent",
                        border: isSelected
                          ? "1px solid var(--primary)"
                          : "1px solid transparent",
                        boxShadow: isSelected
                          ? "0 2px 6px rgba(0,0,0,0.06)"
                          : "none",
                        transition: "all 0.15s ease",
                      }}
                    >
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: "50%",
                          flexShrink: 0,
                          background:
                            status === "green"
                              ? "var(--success)"
                              : status === "orange"
                                ? "var(--warning)"
                                : "var(--text-muted)",
                        }}
                      />
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: isSelected ? 600 : 400,
                          flex: 1,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {p.displayName}
                      </span>
                      {isCurrentActive && (
                        <span
                          title="当前用于总结"
                          style={{
                            fontSize: 10,
                            color: "var(--primary)",
                            fontWeight: 600,
                          }}
                        >
                          ★
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Custom Providers */}
            {local.customProviders && local.customProviders.length > 0 && (
              <div>
                <div
                  style={{
                    fontSize: 10,
                    fontWeight: 600,
                    color: "var(--text-muted)",
                    padding: "4px 8px",
                    textTransform: "uppercase",
                    letterSpacing: 0.5,
                  }}
                >
                  自定义供应商
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {local.customProviders.map((p) => {
                    const status = getProviderStatus(p);
                    const isSelected = selectedTab === p.name;
                    const isCurrentActive = local.activeProvider === p.name;

                    return (
                      <div
                        key={p.name}
                        onClick={() => {
                          setSelectedTab(p.name);
                          setMobileView("detail");
                        }}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          padding: "7px 10px",
                          borderRadius: 6,
                          cursor: "pointer",
                          background: isSelected
                            ? "var(--bg-card)"
                            : "transparent",
                          border: isSelected
                            ? "1px solid var(--primary)"
                            : "1px solid transparent",
                          boxShadow: isSelected
                            ? "0 2px 6px rgba(0,0,0,0.06)"
                            : "none",
                          transition: "all 0.15s ease",
                        }}
                      >
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: "50%",
                            flexShrink: 0,
                            background:
                              status === "green"
                                ? "var(--success)"
                                : status === "orange"
                                  ? "var(--warning)"
                                  : "var(--text-muted)",
                          }}
                        />
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: isSelected ? 600 : 400,
                            flex: 1,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {p.displayName}
                        </span>
                        {isCurrentActive && (
                          <span
                            title="当前用于总结"
                            style={{
                              fontSize: 10,
                              color: "var(--primary)",
                              fontWeight: 600,
                            }}
                          >
                            ★
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Global Preferences Entry */}
            <div
              style={{
                marginTop: "auto",
                borderTop: "1px solid var(--border)",
                paddingTop: 8,
              }}
            >
              <div
                onClick={() => {
                  setSelectedTab("global_preferences");
                  setMobileView("detail");
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "7px 10px",
                  borderRadius: 6,
                  cursor: "pointer",
                  background:
                    selectedTab === "global_preferences"
                      ? "var(--bg-card)"
                      : "transparent",
                  border:
                    selectedTab === "global_preferences"
                      ? "1px solid var(--primary)"
                      : "1px solid transparent",
                }}
              >
                <span style={{ fontSize: 13 }}>⚙️</span>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight:
                      selectedTab === "global_preferences" ? 600 : 400,
                  }}
                >
                  全局总结偏好
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Right Column: Selected Tab Detail (Hidden in mobile list mode) */}
        {(isWide || mobileView === "detail") && (
          <div
            style={{
              flex: 1,
              background: "var(--bg-card)",
              borderRadius: 8,
              border: "1px solid var(--border)",
              padding: 14,
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            {/* Mobile Back Button */}
            {!isWide && (
              <button
                type="button"
                onClick={() => setMobileView("list")}
                style={{
                  alignSelf: "flex-start",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  background: "none",
                  border: "none",
                  color: "var(--primary)",
                  fontSize: 12,
                  cursor: "pointer",
                  padding: "2px 0 6px 0",
                }}
              >
                &larr; 返回供应商列表
              </button>
            )}

            {selectedTab === "global_preferences" ? (
              /* Global Preferences Panel */
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  ⚙️ 全局总结与复核设置
                </div>

                {/* 自动总结 */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "10px 14px",
                    background: "var(--bg-secondary)",
                    borderRadius: 8,
                    border: "1px solid var(--border)",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 2 }}>
                      自动总结
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      打开视频 5 秒后自动开始总结任务
                    </div>
                  </div>
                  <div
                    onClick={() =>
                      setLocal({ ...local, autoSummarize: !local.autoSummarize })
                    }
                    style={{
                      width: 40,
                      height: 22,
                      borderRadius: 11,
                      background: local.autoSummarize
                        ? "var(--primary)"
                        : "var(--border)",
                      cursor: "pointer",
                      position: "relative",
                      transition: "background 0.2s ease",
                    }}
                  >
                    <div
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: "50%",
                        background: "#fff",
                        position: "absolute",
                        top: 2,
                        left: local.autoSummarize ? 20 : 2,
                        transition: "left 0.2s ease",
                        boxShadow: "0 1px 3px rgba(0,0,0,0.2)",
                      }}
                    />
                  </div>
                </div>

                {/* 默认总结深度 */}
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      color: "var(--text-secondary)",
                      marginBottom: 6,
                      fontWeight: 500,
                    }}
                  >
                    默认总结深度
                  </label>
                  <select
                    value={local.defaultDepth}
                    onChange={(e) =>
                      setLocal({
                        ...local,
                        defaultDepth: e.target.value as any,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      border: "1px solid var(--border)",
                      borderRadius: 6,
                      background: "var(--bg)",
                      color: "var(--text)",
                      fontSize: 13,
                    }}
                  >
                    {DEPTH_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 可选模型复核 */}
                <fieldset
                  style={{
                    padding: 12,
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    background: "var(--bg-secondary)",
                  }}
                >
                  <legend
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      padding: "0 6px",
                      color: "var(--text-secondary)",
                    }}
                  >
                    可选模型复核与修正
                  </legend>
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      marginBottom: 10,
                      fontSize: 13,
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={local.reviewEnabled ?? false}
                      onChange={(e) =>
                        setLocal({ ...local, reviewEnabled: e.target.checked })
                      }
                    />
                    启用模型复核与一次修正
                  </label>
                  <div style={{ marginBottom: 6 }}>
                    <label
                      style={{
                        display: "block",
                        fontSize: 12,
                        color: "var(--text-muted)",
                        marginBottom: 4,
                      }}
                    >
                      额外调用总预算 (复核与修正共用，1–20 次)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={local.reviewBudget ?? 3}
                      disabled={!local.reviewEnabled}
                      onChange={(e) =>
                        setLocal({
                          ...local,
                          reviewBudget: Number(e.target.value),
                        })
                      }
                      style={{
                        width: "100%",
                        padding: "6px 10px",
                        border: "1px solid var(--border)",
                        borderRadius: 6,
                        background: "var(--bg)",
                        color: "var(--text)",
                        fontSize: 13,
                        opacity: local.reviewEnabled ? 1 : 0.6,
                      }}
                    />
                  </div>
                  <p
                    style={{
                      fontSize: 11,
                      color: "var(--text-muted)",
                      margin: "6px 0 0 0",
                    }}
                  >
                    默认关闭。开启后将使用同一模型核验各章节，会增加等待时间与 Token 用量。
                  </p>
                </fieldset>
              </div>
            ) : (
              /* Provider Config Panel */
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                {/* Header: Name, Switch, More */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    borderBottom: "1px solid var(--border)",
                    paddingBottom: 10,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16 }}>⬡</span>
                    <span style={{ fontSize: 15, fontWeight: 600 }}>
                      {currentProviderInfo.displayName}
                    </span>
                    {currentProviderInfo.isCustom && (
                      <span
                        style={{
                          fontSize: 10,
                          padding: "1px 6px",
                          borderRadius: 4,
                          background: "var(--bg-secondary)",
                          color: "var(--text-muted)",
                        }}
                      >
                        自定义
                      </span>
                    )}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {/* Enable switch */}
                    <div
                      onClick={() =>
                        updateProviderConfig(currentProviderInfo.name, {
                          enabled: !currentProviderConfig.enabled,
                        })
                      }
                      title={currentProviderConfig.enabled ? "已启用" : "已停用"}
                      style={{
                        width: 36,
                        height: 20,
                        borderRadius: 10,
                        background: currentProviderConfig.enabled
                          ? "var(--primary)"
                          : "var(--border)",
                        cursor: "pointer",
                        position: "relative",
                        transition: "background 0.2s ease",
                      }}
                    >
                      <div
                        style={{
                          width: 16,
                          height: 16,
                          borderRadius: "50%",
                          background: "#fff",
                          position: "absolute",
                          top: 2,
                          left: currentProviderConfig.enabled ? 18 : 2,
                          transition: "left 0.2s ease",
                          boxShadow: "0 1px 2px rgba(0,0,0,0.2)",
                        }}
                      />
                    </div>

                    {/* Delete button if custom */}
                    {currentProviderInfo.isCustom && (
                      <button
                        type="button"
                        onClick={() => handleDeleteProvider(currentProviderInfo.name)}
                        title="删除该供应商"
                        style={{
                          background: "none",
                          border: "none",
                          color: "var(--error)",
                          fontSize: 14,
                          cursor: "pointer",
                          padding: "2px 4px",
                        }}
                      >
                        &#128465;
                      </button>
                    )}
                  </div>
                </div>

                {/* Base URL */}
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      color: "var(--text-secondary)",
                      marginBottom: 4,
                      fontWeight: 500,
                    }}
                  >
                    Base URL
                  </label>
                  <input
                    type="text"
                    value={
                      currentProviderConfig.baseUrl !== undefined
                        ? currentProviderConfig.baseUrl
                        : currentProviderInfo.name === "claude"
                          ? "https://api.anthropic.com"
                          : currentProviderInfo.name === "openai"
                            ? "https://api.openai.com/v1"
                            : currentProviderInfo.name === "deepseek"
                              ? "https://api.deepseek.com/v1"
                              : currentProviderInfo.name === "ollama"
                                ? "http://localhost:11434"
                                : ""
                    }
                    onChange={(e) =>
                      updateProviderConfig(currentProviderInfo.name, {
                        baseUrl: e.target.value,
                      })
                    }
                    placeholder="https://api.openai.com/v1"
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      border: "1px solid var(--border)",
                      borderRadius: 6,
                      background: "var(--bg)",
                      color: "var(--text)",
                      fontSize: 13,
                    }}
                  />
                </div>

                {/* API 格式 */}
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      color: "var(--text-secondary)",
                      marginBottom: 4,
                      fontWeight: 500,
                    }}
                  >
                    API 格式
                  </label>
                  <select
                    value={
                      currentProviderInfo.apiFormat ||
                      (currentProviderInfo.name === "claude"
                        ? "anthropic"
                        : "openai")
                    }
                    onChange={(e) => {
                      const fmt = e.target.value as "openai" | "anthropic";
                      // update customProviders if custom
                      if (currentProviderInfo.isCustom) {
                        setLocal((prev) => ({
                          ...prev,
                          customProviders: (prev.customProviders || []).map((cp) =>
                            cp.name === currentProviderInfo.name
                              ? { ...cp, apiFormat: fmt }
                              : cp,
                          ),
                        }));
                      }
                    }}
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      border: "1px solid var(--border)",
                      borderRadius: 6,
                      background: "var(--bg)",
                      color: "var(--text)",
                      fontSize: 13,
                    }}
                  >
                    <option value="openai">
                      Chat Completions (/chat/completions)
                    </option>
                    <option value="anthropic">
                      Anthropic Messages (/v1/messages)
                    </option>
                  </select>
                </div>

                {/* API Key */}
                {currentProviderInfo.needsApiKey && (
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: 12,
                        color: "var(--text-secondary)",
                        marginBottom: 4,
                        fontWeight: 500,
                      }}
                    >
                      API Key
                    </label>
                    <div style={{ position: "relative" }}>
                      <input
                        type={showApiKey ? "text" : "password"}
                        value={currentProviderConfig.apiKey}
                        onChange={(e) =>
                          updateProviderConfig(currentProviderInfo.name, {
                            apiKey: e.target.value,
                          })
                        }
                        placeholder="sk-..."
                        style={{
                          width: "100%",
                          padding: "8px 32px 8px 10px",
                          border: "1px solid var(--border)",
                          borderRadius: 6,
                          background: "var(--bg)",
                          color: "var(--text)",
                          fontSize: 13,
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey(!showApiKey)}
                        style={{
                          position: "absolute",
                          right: 8,
                          top: "50%",
                          transform: "translateY(-50%)",
                          background: "none",
                          border: "none",
                          color: "var(--text-muted)",
                          fontSize: 14,
                          cursor: "pointer",
                          padding: 2,
                        }}
                        title={showApiKey ? "隐藏密钥" : "显示明文"}
                      >
                        {showApiKey ? "👁️" : "👁"}
                      </button>
                    </div>
                  </div>
                )}

                {/* Model List Header */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginTop: 6,
                    borderTop: "1px solid var(--border)",
                    paddingTop: 12,
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 600 }}>模型列表</div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingModel(null);
                      setIsModelModalOpen(true);
                    }}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      background: "var(--bg-secondary)",
                      border: "1px solid var(--border)",
                      fontSize: 12,
                      fontWeight: 500,
                      color: "var(--text)",
                      cursor: "pointer",
                    }}
                  >
                    + 添加模型
                  </button>
                </div>

                {/* Models Cards List */}
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {(currentProviderConfig.modelsConfig || []).map((model) => {
                    const isActive =
                      local.activeProvider === currentProviderInfo.name &&
                      local.activeModel === model.id;
                    const test = testStatus[model.id];

                    // Determine tags
                    const ctxTag =
                      (model.contextWindow || 0) >= 1000000
                        ? "1M"
                        : (model.contextWindow || 0) >= 100000
                          ? `${Math.round((model.contextWindow || 0) / 1000)}K`
                          : undefined;

                    const hasReasoning =
                      Boolean(model.reasoningParams?.trim()) &&
                      model.reasoningParams?.trim() !== "{}";

                    return (
                      <div
                        key={model.id}
                        onClick={() => handleSelectActiveModel(model.id)}
                        style={{
                          padding: "8px 12px",
                          borderRadius: 8,
                          border: `1px solid ${isActive ? "var(--primary)" : "var(--border)"}`,
                          background: isActive
                            ? "var(--primary-light)"
                            : "var(--bg)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          cursor: "pointer",
                          transition: "all 0.15s ease",
                        }}
                      >
                        {/* Left: Model Name & Tags */}
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            flex: 1,
                            minWidth: 0,
                          }}
                        >
                          <span
                            style={{
                              fontSize: 13,
                              fontWeight: isActive ? 600 : 500,
                              color: isActive
                                ? "var(--primary-dark)"
                                : "var(--text)",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {model.name || model.id}
                          </span>

                          {/* Badges */}
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 4,
                              flexShrink: 0,
                            }}
                          >
                            {isActive && (
                              <span
                                style={{
                                  fontSize: 10,
                                  background: "var(--primary)",
                                  color: "#fff",
                                  padding: "1px 6px",
                                  borderRadius: 4,
                                  fontWeight: 600,
                                }}
                              >
                                当前使用
                              </span>
                            )}
                            {ctxTag && (
                              <span
                                style={{
                                  fontSize: 10,
                                  background: "var(--bg-secondary)",
                                  border: "1px solid var(--border)",
                                  padding: "1px 5px",
                                  borderRadius: 4,
                                  color: "var(--text-muted)",
                                }}
                              >
                                {ctxTag}
                              </span>
                            )}
                            {hasReasoning && (
                              <span
                                style={{
                                  fontSize: 10,
                                  background: "var(--tag-bg)",
                                  color: "var(--tag-text)",
                                  padding: "1px 5px",
                                  borderRadius: 4,
                                }}
                                title="配置了自定义推理参数"
                              >
                                推理
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Right: Actions */}
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            flexShrink: 0,
                          }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {/* Test Status or Button */}
                          {test?.status === "testing" ? (
                            <span
                              style={{
                                fontSize: 11,
                                color: "var(--warning)",
                              }}
                            >
                              测速中...
                            </span>
                          ) : test?.status === "success" ? (
                            <span
                              style={{
                                fontSize: 11,
                                color: "var(--success)",
                                fontWeight: 500,
                              }}
                            >
                              ✓ {test.message}
                            </span>
                          ) : test?.status === "error" ? (
                            <span
                              style={{
                                fontSize: 11,
                                color: "var(--error)",
                              }}
                              title={test.message}
                            >
                              ✕ 失败
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleTestModel(model)}
                              title="测试该模型连通性与延迟"
                              style={{
                                background: "none",
                                border: "none",
                                color: "var(--text-muted)",
                                fontSize: 13,
                                cursor: "pointer",
                                padding: "2px 4px",
                              }}
                            >
                              ⚡
                            </button>
                          )}

                          {/* Edit button */}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingModel(model);
                              setIsModelModalOpen(true);
                            }}
                            title="编辑模型配置"
                            style={{
                              background: "none",
                              border: "none",
                              color: "var(--text-muted)",
                              fontSize: 13,
                              cursor: "pointer",
                              padding: "2px 4px",
                            }}
                          >
                            ✏️
                          </button>

                          {/* Delete button */}
                          <button
                            type="button"
                            onClick={() => handleDeleteModel(model.id)}
                            title="删除模型"
                            style={{
                              background: "none",
                              border: "none",
                              color: "var(--text-muted)",
                              fontSize: 13,
                              cursor: "pointer",
                              padding: "2px 4px",
                            }}
                          >
                            🗑
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {(!currentProviderConfig.modelsConfig ||
                    currentProviderConfig.modelsConfig.length === 0) && (
                    <div
                      style={{
                        padding: "16px",
                        textAlign: "center",
                        color: "var(--text-muted)",
                        fontSize: 12,
                      }}
                    >
                      暂无模型，点击右上角 “+ 添加模型”
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Save Settings Button */}
      <div style={{ marginTop: 6 }}>
        <button
          type="button"
          onClick={() => {
            onSave(local);
            showToast?.("模型设置已成功保存！");
          }}
          style={{
            width: "100%",
            padding: "10px 0",
            background: "var(--primary)",
            border: "none",
            borderRadius: 8,
            color: "#fff",
            fontSize: 14,
            fontWeight: 600,
            cursor: "pointer",
            boxShadow: "0 4px 12px rgba(251, 114, 153, 0.25)",
            transition: "all 0.2s ease",
          }}
        >
          &#128190; 保存全部设置
        </button>
      </div>

      {/* Model Config Modal */}
      <ModelConfigModal
        isOpen={isModelModalOpen}
        model={editingModel}
        onSave={handleSaveModelConfig}
        onClose={() => {
          setIsModelModalOpen(false);
          setEditingModel(null);
        }}
      />

      {/* Add Custom Provider Modal */}
      {showAddProviderModal && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0,0,0,0.65)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 9999,
            padding: 12,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAddProviderModal(false);
          }}
        >
          <div
            className="animate-fadeIn"
            style={{
              background: "var(--bg)",
              borderRadius: 12,
              border: "1px solid var(--border)",
              width: "100%",
              maxWidth: 420,
              padding: 18,
              display: "flex",
              flexDirection: "column",
              gap: 12,
              boxShadow: "0 16px 36px rgba(0,0,0,0.35)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontWeight: 600,
                fontSize: 15,
              }}
            >
              <span>+ 添加自定义供应商</span>
              <button
                type="button"
                onClick={() => setShowAddProviderModal(false)}
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--text-muted)",
                  fontSize: 18,
                  cursor: "pointer",
                }}
              >
                &#10005;
              </button>
            </div>

            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 12,
                  color: "var(--text-secondary)",
                  marginBottom: 4,
                }}
              >
                供应商名称 *
              </label>
              <input
                type="text"
                value={newCustomProvider.name}
                onChange={(e) =>
                  setNewCustomProvider({
                    ...newCustomProvider,
                    name: e.target.value,
                  })
                }
                placeholder="如 火山 Agent Plan, SiliconFlow"
                style={{
                  width: "100%",
                  padding: "7px 10px",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  background: "var(--bg-secondary)",
                  color: "var(--text)",
                  fontSize: 13,
                }}
              />
            </div>

            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 12,
                  color: "var(--text-secondary)",
                  marginBottom: 4,
                }}
              >
                API 格式
              </label>
              <select
                value={newCustomProvider.apiFormat}
                onChange={(e) =>
                  setNewCustomProvider({
                    ...newCustomProvider,
                    apiFormat: e.target.value as "openai" | "anthropic",
                  })
                }
                style={{
                  width: "100%",
                  padding: "7px 10px",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  background: "var(--bg-secondary)",
                  color: "var(--text)",
                  fontSize: 13,
                }}
              >
                <option value="openai">
                  Chat Completions (/chat/completions)
                </option>
                <option value="anthropic">
                  Anthropic Messages (/v1/messages)
                </option>
              </select>
            </div>

            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 12,
                  color: "var(--text-secondary)",
                  marginBottom: 4,
                }}
              >
                Base URL *
              </label>
              <input
                type="text"
                value={newCustomProvider.baseUrl}
                onChange={(e) =>
                  setNewCustomProvider({
                    ...newCustomProvider,
                    baseUrl: e.target.value,
                  })
                }
                placeholder="https://api.example.com/v1"
                style={{
                  width: "100%",
                  padding: "7px 10px",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  background: "var(--bg-secondary)",
                  color: "var(--text)",
                  fontSize: 13,
                }}
              />
            </div>

            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 12,
                  color: "var(--text-secondary)",
                  marginBottom: 4,
                }}
              >
                API Key
              </label>
              <input
                type="password"
                value={newCustomProvider.apiKey}
                onChange={(e) =>
                  setNewCustomProvider({
                    ...newCustomProvider,
                    apiKey: e.target.value,
                  })
                }
                placeholder="sk-..."
                style={{
                  width: "100%",
                  padding: "7px 10px",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  background: "var(--bg-secondary)",
                  color: "var(--text)",
                  fontSize: 13,
                }}
              />
            </div>

            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 12,
                  color: "var(--text-secondary)",
                  marginBottom: 4,
                }}
              >
                默认模型 ID
              </label>
              <input
                type="text"
                value={newCustomProvider.modelId}
                onChange={(e) =>
                  setNewCustomProvider({
                    ...newCustomProvider,
                    modelId: e.target.value,
                  })
                }
                placeholder="如 deepseek-ai/DeepSeek-V3"
                style={{
                  width: "100%",
                  padding: "7px 10px",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  background: "var(--bg-secondary)",
                  color: "var(--text)",
                  fontSize: 13,
                }}
              />
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                marginTop: 6,
              }}
            >
              <button
                type="button"
                onClick={() => setShowAddProviderModal(false)}
                style={{
                  padding: "6px 14px",
                  background: "none",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  color: "var(--text)",
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleAddCustomProvider}
                style={{
                  padding: "6px 16px",
                  background: "var(--primary)",
                  border: "none",
                  borderRadius: 6,
                  color: "#fff",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                添加供应商
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
