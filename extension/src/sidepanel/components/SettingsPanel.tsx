import React, { useState, useEffect, useMemo } from "react";
import type {
  ExtensionSettings,
  ProviderConfig,
  ModelItemConfig,
} from "../../shared/types/settings";
import type { ProviderInfo } from "../../shared/types/api";
import {
  BUILTIN_PROVIDERS,
  PROVIDER_TEMPLATES,
  createDefaultModelConfig,
  type ProviderTemplate,
} from "../../shared/constants/providers";
import ModelConfigModal from "./ModelConfigModal";
import { normalizeBaseUrl } from "../../services/settings";

export function getBaseUrlPlaceholder(providerId: string, apiFormat?: string): string {
  if (providerId === "claude" || apiFormat === "anthropic") return "https://api.anthropic.com";
  if (providerId === "ollama" || apiFormat === "ollama") return "http://localhost:11434";
  if (providerId === "deepseek") return "https://api.deepseek.com/v1";
  if (providerId === "siliconflow") return "https://api.siliconflow.cn/v1";
  if (providerId === "openrouter") return "https://openrouter.ai/api/v1";
  if (providerId === "moonshot") return "https://api.moonshot.cn/v1";
  if (providerId === "volcengine") return "https://ark.cn-beijing.volces.com/api/v3";
  return "https://api.openai.com/v1";
}

interface Props {
  settings: ExtensionSettings;
  onSave: (settings: ExtensionSettings, closeView?: boolean) => void;
  showToast?: (msg: string) => void;
}

const DEPTH_OPTIONS = [
  { value: "full_notes" as const, label: "完整笔记 (详细章节与要点)" },
  { value: "brief" as const, label: "简洁摘要 (1-2句话核心提炼)" },
  { value: "key_points" as const, label: "突出关键点与时间戳" },
];

export default function SettingsPanel({ settings, onSave, showToast }: Props) {
  // Page Mode: "video_settings" (Level 1) or "model_settings" (Level 2)
  const [pageMode, setPageMode] = useState<"video_settings" | "model_settings">(
    "video_settings",
  );

  // Normalize settings so all providers are treated uniformly as custom providers
  const [local, setLocal] = useState<ExtensionSettings>(() => {
    const s = { ...settings };
    const initialCustom: ProviderInfo[] = [...(s.customProviders || [])];
    const updatedProviders = { ...s.providers };

    // If customProviders is empty but s.providers has built-in ones, migrate them into the unified custom pool
    if (initialCustom.length === 0) {
      for (const bp of BUILTIN_PROVIDERS) {
        const cfg = updatedProviders[bp.name];
        const modelsConfig =
          cfg?.modelsConfig && cfg.modelsConfig.length > 0
            ? cfg.modelsConfig
            : bp.modelsConfig && bp.modelsConfig.length > 0
              ? bp.modelsConfig
              : bp.models.map((m) => createDefaultModelConfig(m));

        initialCustom.push({
          name: bp.name,
          displayName: bp.displayName,
          models: bp.models,
          needsBaseUrl: bp.needsBaseUrl,
          needsApiKey: bp.needsApiKey,
          apiFormat: bp.apiFormat || (bp.name === "claude" ? "anthropic" : "openai"),
          isCustom: true,
          modelsConfig,
        });

        updatedProviders[bp.name] = {
          id: bp.name,
          displayName: bp.displayName,
          apiKey: cfg?.apiKey || "",
          baseUrl: cfg?.baseUrl,
          apiFormat: bp.apiFormat || (bp.name === "claude" ? "anthropic" : "openai"),
          defaultModel: cfg?.defaultModel || modelsConfig[0]?.id || "",
          enabled: cfg?.enabled ?? true,
          chunkChars: cfg?.chunkChars ?? 12000,
          maxTokens: cfg?.maxTokens ?? 4096,
          modelsConfig,
        };
      }
    } else {
      // Ensure all custom providers have their configs ready in updatedProviders
      for (const cp of initialCustom) {
        const cfg = updatedProviders[cp.name];
        const modelsConfig =
          cfg?.modelsConfig && cfg.modelsConfig.length > 0
            ? cfg.modelsConfig
            : cp.modelsConfig && cp.modelsConfig.length > 0
              ? cp.modelsConfig
              : (cp.models || []).map((m) => createDefaultModelConfig(m));

        updatedProviders[cp.name] = {
          id: cp.name,
          displayName: cp.displayName,
          apiKey: cfg?.apiKey || "",
          baseUrl: cfg?.baseUrl,
          apiFormat: cp.apiFormat || cfg?.apiFormat || "openai",
          defaultModel: cfg?.defaultModel || modelsConfig[0]?.id || "",
          enabled: cfg?.enabled ?? true,
          chunkChars: cfg?.chunkChars ?? 12000,
          maxTokens: cfg?.maxTokens ?? 4096,
          modelsConfig,
        };
      }
    }

    return {
      ...s,
      customProviders: initialCustom,
      providers: updatedProviders,
    };
  });

  // Selected provider in Level 2 (model settings)
  const [selectedProviderId, setSelectedProviderId] = useState<string>(() => {
    return (
      settings.activeProvider ||
      (local.customProviders && local.customProviders[0]?.name) ||
      "deepseek"
    );
  });

  // Model ID currently being configured inline on the provider page
  const [configuringModelId, setConfiguringModelId] = useState<string>("");
  const [inlineJsonError, setInlineJsonError] = useState<string | null>(null);

  // Mobile navigation state for Level 2 ("list" or "detail")
  const [modelMobileView, setModelMobileView] = useState<"list" | "detail">("list");
  const [windowWidth, setWindowWidth] = useState(
    typeof window !== "undefined" ? window.innerWidth : 600,
  );

  // Model modal state for adding new model
  const [editingModel, setEditingModel] = useState<ModelItemConfig | null>(null);
  const [isModelModalOpen, setIsModelModalOpen] = useState(false);

  // Add Provider Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<string>("deepseek");
  const [newProviderForm, setNewProviderForm] = useState<{
    name: string;
    apiFormat: "openai" | "anthropic" | "ollama";
    baseUrl: string;
    apiKey: string;
    modelsConfig: ModelItemConfig[];
  }>({
    name: "DeepSeek",
    apiFormat: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    apiKey: "",
    modelsConfig: PROVIDER_TEMPLATES[0].modelsConfig,
  });

  // Rename provider inline state
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");

  // API Key show/hide toggle
  const [showApiKey, setShowApiKey] = useState(false);

  // Latency test state
  const [testStatus, setTestStatus] = useState<
    Record<string, { status: "testing" | "success" | "error"; message: string }>
  >({});

  // Inline live test status for currently edited model & reasoning params
  const [inlineTestStatus, setInlineTestStatus] = useState<{
    status: "idle" | "testing" | "success" | "error";
    message: string;
  }>({ status: "idle", message: "" });

  // Quick add model ID state
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickModelId, setQuickModelId] = useState("");

  // Responsive resize
  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const isWide = windowWidth >= 520;

  // Unified provider list
  const unifiedProviders = useMemo(() => {
    return local.customProviders || [];
  }, [local.customProviders]);

  // Current provider in Level 2
  const currentProvider = useMemo(() => {
    return (
      unifiedProviders.find((p) => p.name === selectedProviderId) ||
      unifiedProviders[0] || {
        name: "unknown",
        displayName: "未命名",
        models: [],
        needsBaseUrl: true,
        needsApiKey: true,
        apiFormat: "openai",
      }
    );
  }, [unifiedProviders, selectedProviderId]);

  const currentConfig = useMemo(() => {
    return (
      local.providers[currentProvider.name] || {
        id: currentProvider.name,
        displayName: currentProvider.displayName,
        apiKey: "",
        baseUrl: "",
        apiFormat: currentProvider.apiFormat || "openai",
        defaultModel: "",
        enabled: true,
        chunkChars: 12000,
        maxTokens: 4096,
        modelsConfig: currentProvider.modelsConfig || [],
      }
    );
  }, [local.providers, currentProvider]);

  // Active model config being edited inline on this provider's page
  const activeConfiguredModel = useMemo(() => {
    const list = currentConfig.modelsConfig || [];
    if (configuringModelId) {
      const found = list.find((m) => m.id === configuringModelId);
      if (found) return found;
    }
    const def = list.find((m) => m.id === currentConfig.defaultModel);
    return def || list[0] || null;
  }, [currentConfig.modelsConfig, currentConfig.defaultModel, configuringModelId]);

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

  const getStatus = (p: ProviderInfo) => {
    const cfg = local.providers[p.name];
    if (!cfg || !cfg.enabled) return "gray";
    if (cfg.apiFormat !== "ollama" && !cfg.apiKey.trim()) return "orange";
    if (!cfg.baseUrl?.trim()) return "orange";
    return "green";
  };

  // Update a field on the actively configured model
  const handleUpdateModelField = <K extends keyof ModelItemConfig>(
    key: K,
    val: ModelItemConfig[K],
  ) => {
    if (!activeConfiguredModel) return;
    const pName = currentProvider.name;
    const existingList = currentConfig.modelsConfig || [];
    const updatedList = existingList.map((m) =>
      m.id === activeConfiguredModel.id ? { ...m, [key]: val } : m,
    );
    updateProviderConfig(pName, {
      modelsConfig: updatedList,
    });
  };

  const handleUpdateModelReasoningParams = (val: string) => {
    handleUpdateModelField("reasoningParams", val);
    const trimmed = val.trim();
    if (!trimmed || trimmed === "{}") {
      setInlineJsonError(null);
      return;
    }
    try {
      JSON.parse(val);
      setInlineJsonError(null);
    } catch (e) {
      setInlineJsonError(e instanceof Error ? e.message : "JSON 格式无效");
    }
  };

  const handleFormatActiveModelJson = () => {
    if (!activeConfiguredModel?.reasoningParams) return;
    try {
      const parsed = JSON.parse(activeConfiguredModel.reasoningParams);
      handleUpdateModelReasoningParams(JSON.stringify(parsed, null, 2));
    } catch {
      // ignore
    }
  };

  // Quick add a model by ID without opening full modal
  const handleQuickAddModel = () => {
    const trimmed = quickModelId.trim();
    if (!trimmed) return;
    const pName = currentProvider.name;
    const existingList = currentConfig.modelsConfig || [];
    if (existingList.some((m) => m.id === trimmed)) {
      showToast?.(`模型 ${trimmed} 已存在`);
      setConfiguringModelId(trimmed);
      setQuickModelId("");
      setShowQuickAdd(false);
      return;
    }
    const newModel = createDefaultModelConfig(trimmed);
    const updatedList = [...existingList, newModel];
    updateProviderConfig(pName, {
      modelsConfig: updatedList,
      defaultModel: trimmed,
    });
    setLocal((prev) => ({
      ...prev,
      activeModel: prev.activeProvider === pName ? trimmed : prev.activeModel,
      customProviders: (prev.customProviders || []).map((cp) =>
        cp.name === pName
          ? {
              ...cp,
              models: updatedList.map((m) => m.id),
              modelsConfig: updatedList,
            }
          : cp,
      ),
    }));
    setConfiguringModelId(trimmed);
    setQuickModelId("");
    setShowQuickAdd(false);
    showToast?.(`已快速添加模型: ${trimmed}`);
  };

  // Test currently actively edited model & reasoning params inline
  const handleTestActiveInlineConfig = () => {
    if (!activeConfiguredModel) return;
    const pCfg = currentConfig;
    const placeholder = getBaseUrlPlaceholder(currentProvider.name, pCfg.apiFormat);
    const rawBaseUrl = (pCfg.baseUrl || "").trim() || placeholder;
    const baseUrl = normalizeBaseUrl(rawBaseUrl, placeholder);

    if (pCfg.apiFormat !== "ollama" && !pCfg.apiKey.trim()) {
      setInlineTestStatus({ status: "error", message: "缺少 API Key，请先填写" });
      return;
    }

    let extraParams: Record<string, any> | undefined;
    if (activeConfiguredModel.reasoningParams?.trim()) {
      try {
        extraParams = JSON.parse(activeConfiguredModel.reasoningParams);
      } catch {
        setInlineTestStatus({ status: "error", message: "推理参数 JSON 格式有误，请修正" });
        return;
      }
    }

    setInlineTestStatus({ status: "testing", message: "正在发起连通性与参数校验..." });
    const startTime = Date.now();
    chrome.runtime.sendMessage(
      {
        type: "VALIDATE_PROVIDER",
        payload: {
          apiFormat: pCfg.apiFormat || "openai",
          apiKey: pCfg.apiKey,
          baseUrl,
          model: activeConfiguredModel.id,
          extraParams,
        },
      },
      (res: { ok: boolean; error?: string }) => {
        const latency = Date.now() - startTime;
        if (chrome.runtime.lastError) {
          setInlineTestStatus({ status: "error", message: "网络或扩展通信异常" });
          return;
        }
        if (res?.ok) {
          setInlineTestStatus({ status: "success", message: `连通正常 (${latency}ms)` });
        } else {
          setInlineTestStatus({
            status: "error",
            message: res?.error ? res.error.slice(0, 48) : "测试未通过",
          });
        }
      },
    );
  };

  // Switch template in Add Modal
  const handleSelectTemplate = (tpl: ProviderTemplate) => {
    setSelectedTemplate(tpl.id);
    setNewProviderForm({
      name: tpl.displayName,
      apiFormat: tpl.apiFormat,
      baseUrl: tpl.baseUrl,
      apiKey: "",
      modelsConfig: tpl.modelsConfig.map((m) => ({ ...m })),
    });
  };

  // Add new provider from modal
  const handleConfirmAddProvider = () => {
    if (!newProviderForm.name.trim()) {
      alert("请填写供应商名称");
      return;
    }

    const id = `provider_${Date.now()}`;
    const models = newProviderForm.modelsConfig;
    const defaultModel = models[0]?.id || "default-model";

    const newInfo: ProviderInfo = {
      name: id,
      displayName: newProviderForm.name.trim(),
      models: models.map((m) => m.id),
      needsBaseUrl: true,
      needsApiKey: newProviderForm.apiFormat !== "ollama",
      apiFormat: newProviderForm.apiFormat,
      isCustom: true,
      modelsConfig: models,
    };

    setLocal((prev) => ({
      ...prev,
      customProviders: [...(prev.customProviders || []), newInfo],
      providers: {
        ...prev.providers,
        [id]: {
          id,
          displayName: newProviderForm.name.trim(),
          apiKey: newProviderForm.apiKey.trim(),
          baseUrl: newProviderForm.baseUrl.trim(),
          apiFormat: newProviderForm.apiFormat,
          defaultModel,
          enabled: true,
          chunkChars: 12000,
          maxTokens: 4096,
          modelsConfig: models,
        },
      },
      activeProvider: id,
      activeModel: defaultModel,
    }));

    setSelectedProviderId(id);
    setConfiguringModelId(defaultModel);
    setModelMobileView("detail");
    setShowAddModal(false);
    showToast?.(`已添加供应商 ${newProviderForm.name}`);
  };

  // Delete provider
  const handleDeleteProvider = (providerId: string) => {
    if (!confirm("确定要删除此供应商吗？该操作不可撤销。")) return;

    const remaining = (local.customProviders || []).filter(
      (p) => p.name !== providerId,
    );
    const { [providerId]: _, ...restProviders } = local.providers;

    const fallbackActive = remaining[0]?.name || "";
    const fallbackModel =
      remaining[0]?.modelsConfig?.[0]?.id || remaining[0]?.models?.[0] || "";

    setLocal((prev) => ({
      ...prev,
      customProviders: remaining,
      providers: restProviders,
      activeProvider:
        prev.activeProvider === providerId ? fallbackActive : prev.activeProvider,
      activeModel:
        prev.activeProvider === providerId ? fallbackModel : prev.activeModel,
    }));

    if (selectedProviderId === providerId) {
      setSelectedProviderId(fallbackActive);
    }
    setModelMobileView("list");
    showToast?.("已删除供应商");
  };

  // Rename provider
  const handleSaveRename = () => {
    if (!renameValue.trim()) {
      setIsRenaming(false);
      return;
    }
    const pName = currentProvider.name;
    const newName = renameValue.trim();

    setLocal((prev) => ({
      ...prev,
      customProviders: (prev.customProviders || []).map((p) =>
        p.name === pName ? { ...p, displayName: newName } : p,
      ),
      providers: {
        ...prev.providers,
        [pName]: {
          ...prev.providers[pName],
          displayName: newName,
        },
      },
    }));

    setIsRenaming(false);
    showToast?.("供应商名称已修改");
  };

  // Test individual model connectivity
  const handleTestModel = (model: ModelItemConfig) => {
    const pCfg = currentConfig;
    const baseUrl = (pCfg.baseUrl || "").trim();

    if (pCfg.apiFormat !== "ollama" && !pCfg.apiKey.trim()) {
      setTestStatus((prev) => ({
        ...prev,
        [model.id]: { status: "error", message: "缺少 API Key" },
      }));
      return;
    }

    if (!baseUrl) {
      setTestStatus((prev) => ({
        ...prev,
        [model.id]: { status: "error", message: "缺少 Base URL" },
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
          apiFormat: pCfg.apiFormat || "openai",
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
            [model.id]: { status: "error", message: "网络或权限错误" },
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
              message: res?.error ? res.error.slice(0, 32) : "测试失败",
            },
          }));
        }
      },
    );
  };

  // Model Config Save from Modal
  const handleSaveModelConfig = (saved: ModelItemConfig) => {
    const pName = currentProvider.name;
    const existingList = currentConfig.modelsConfig || [];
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
          : currentConfig.defaultModel,
    });

    setLocal((prev) => ({
      ...prev,
      customProviders: (prev.customProviders || []).map((cp) =>
        cp.name === pName
          ? {
              ...cp,
              models: updatedList.map((m) => m.id),
              modelsConfig: updatedList,
            }
          : cp,
      ),
    }));

    setConfiguringModelId(saved.id);

    if (local.activeProvider === pName && local.activeModel === saved.id) {
      setLocal((prev) => ({
        ...prev,
        activeModel: saved.id,
      }));
    }

    showToast?.(`模型 ${saved.id} 配置已更新`);
  };

  // Delete Model
  const handleDeleteModel = (modelId: string) => {
    const pName = currentProvider.name;
    const existingList = currentConfig.modelsConfig || [];
    const updatedList = existingList.filter((m) => m.id !== modelId);

    const newDefault =
      currentConfig.defaultModel === modelId
        ? updatedList[0]?.id || ""
        : currentConfig.defaultModel;

    updateProviderConfig(pName, {
      modelsConfig: updatedList,
      defaultModel: newDefault,
    });

    setLocal((prev) => ({
      ...prev,
      customProviders: (prev.customProviders || []).map((cp) =>
        cp.name === pName
          ? {
              ...cp,
              models: updatedList.map((m) => m.id),
              modelsConfig: updatedList,
            }
          : cp,
      ),
    }));

    if (configuringModelId === modelId) {
      setConfiguringModelId(newDefault);
    }

    if (local.activeProvider === pName && local.activeModel === modelId) {
      setLocal((prev) => ({
        ...prev,
        activeModel: newDefault,
      }));
    }
    showToast?.("已删除模型");
  };

  // Level 1: Switch active model directly from dropdown
  const handleActiveModelSelectChange = (combined: string) => {
    const [pId, mId] = combined.split(":::");
    if (!pId || !mId) return;

    setLocal((prev) => ({
      ...prev,
      activeProvider: pId,
      activeModel: mId,
    }));
    updateProviderConfig(pId, {
      defaultModel: mId,
    });
    showToast?.(`已切换当前模型为 ${mId}`);
  };

  // ==========================================
  // LEVEL 1: 视频总结设置页面 (首屏)
  // ==========================================
  if (pageMode === "video_settings") {
    return (
      <div
        className="animate-fadeIn"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 14,
          color: "var(--text)",
          marginBottom: 20,
        }}
      >
        {/* Header */}
        <div
          style={{
            borderBottom: "1px solid var(--border)",
            paddingBottom: 8,
          }}
        >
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
            <span>&#9881;</span> 视频总结设置
          </h3>
          <p
            style={{
              fontSize: 11,
              color: "var(--text-muted)",
              margin: "3px 0 0 0",
            }}
          >
            日常视频总结参数配置，大模型底座与接口参数请点击下方卡片进入
          </p>
        </div>

        {/* 1. 当前总结使用模型 (快速切换) */}
        <div
          style={{
            padding: "12px 14px",
            background: "var(--bg-secondary)",
            borderRadius: 8,
            border: "1px solid var(--border)",
          }}
        >
          <div
            style={{
              fontSize: 13,
              fontWeight: 600,
              marginBottom: 4,
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <span>🤖</span> 当前使用的模型
          </div>
          <p
            style={{
              fontSize: 11,
              color: "var(--text-muted)",
              margin: "0 0 8px 0",
            }}
          >
            日常执行视频总结时直接调用的模型
          </p>

          <select
            value={`${local.activeProvider}:::${local.activeModel}`}
            onChange={(e) => handleActiveModelSelectChange(e.target.value)}
            style={{
              width: "100%",
              padding: "8px 10px",
              border: "1px solid var(--border)",
              borderRadius: 6,
              background: "var(--bg)",
              color: "var(--text)",
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            {unifiedProviders.map((p) => {
              const cfg = local.providers[p.name];
              const models =
                cfg?.modelsConfig && cfg.modelsConfig.length > 0
                  ? cfg.modelsConfig
                  : p.modelsConfig || [];

              return (
                <optgroup key={p.name} label={p.displayName}>
                  {models.map((m) => (
                    <option key={m.id} value={`${p.name}:::${m.id}`}>
                      {m.name ? `${m.name} (${m.id})` : m.id}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </div>

        {/* 2. 自动总结开关 */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 14px",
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
              打开 B 站视频 5 秒后自动启动生成笔记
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

        {/* 3. 默认总结深度 */}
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

        {/* 4. 可选模型复核与修正 */}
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

        {/* 5. 跨入 Level 2 的入口卡片 */}
        <div
          onClick={() => {
            // Sync to currently selected provider from Level 1
            if (local.activeProvider) {
              setSelectedProviderId(local.activeProvider);
              setConfiguringModelId(local.activeModel);
            }
            setPageMode("model_settings");
            // Show list first on narrow screens so user sees all suppliers
            setModelMobileView("list");
          }}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 16px",
            background: "var(--primary-light)",
            border: "1px solid var(--primary)",
            borderRadius: 8,
            cursor: "pointer",
            transition: "all 0.2s ease",
            boxShadow: "0 2px 6px rgba(251, 114, 153, 0.12)",
          }}
        >
          <div>
            <div
              style={{
                fontSize: 14,
                fontWeight: 600,
                color: "var(--primary-dark)",
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginBottom: 3,
              }}
            >
              <span>⚙️</span> 大模型服务与接口设置
            </div>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
              已配置 {unifiedProviders.length} 个供应商 · 支持自定义 Base URL、Key 与推理参数映射
            </div>
          </div>
          <div
            style={{
              fontSize: 16,
              color: "var(--primary)",
              fontWeight: 600,
              marginLeft: 12,
            }}
          >
            进入 &#10140;
          </div>
        </div>

        {/* Save Settings */}
        <div style={{ marginTop: 4, display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={() => {
              onSave(local, false);
              showToast?.("设置已成功保存！");
            }}
            style={{
              flex: 1,
              padding: "10px 0",
              background: "var(--primary)",
              border: "none",
              borderRadius: 8,
              color: "#fff",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              boxShadow: "0 4px 12px rgba(251, 114, 153, 0.25)",
            }}
          >
            &#128190; 保存视频设置
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(local, true);
            }}
            style={{
              padding: "10px 14px",
              background: "var(--bg-secondary)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              color: "var(--text)",
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer",
            }}
            title="保存后直接返回视频摘要主视图"
          >
            保存并返回摘要
          </button>
        </div>
      </div>
    );
  }

  // ==========================================
  // LEVEL 2: 大模型配置中心 (第二页)
  // ==========================================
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
      {/* Level 2 Top Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid var(--border)",
          paddingBottom: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            type="button"
            onClick={() => setPageMode("video_settings")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              background: "var(--bg-secondary)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              padding: "4px 10px",
              fontSize: 12,
              fontWeight: 500,
              color: "var(--text)",
              cursor: "pointer",
            }}
          >
            &larr; 返回视频设置
          </button>
          <div>
            <h3
              style={{
                fontSize: 14,
                fontWeight: 600,
                margin: 0,
              }}
            >
              大模型配置中心
            </h3>
          </div>
        </div>
        <div>
          <button
            type="button"
            onClick={() => {
              setSelectedTemplate("deepseek");
              setNewProviderForm({
                name: "DeepSeek",
                apiFormat: "openai",
                baseUrl: "https://api.deepseek.com/v1",
                apiKey: "",
                modelsConfig: PROVIDER_TEMPLATES[0].modelsConfig,
              });
              setShowAddModal(true);
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: "4px 10px",
              background: "var(--primary)",
              border: "none",
              borderRadius: 6,
              fontSize: 12,
              fontWeight: 500,
              color: "#fff",
              cursor: "pointer",
            }}
          >
            + 添加供应商
          </button>
        </div>
      </div>

      {/* Main Master-Detail Container */}
      <div
        style={{
          display: "flex",
          flexDirection: isWide ? "row" : "column",
          gap: 12,
          minHeight: 460,
        }}
      >
        {/* Left Column: Unified Provider List */}
        {(isWide || modelMobileView === "list") && (
          <div
            style={{
              width: isWide ? 180 : "100%",
              flexShrink: 0,
              background: "var(--bg-secondary)",
              borderRadius: 8,
              border: "1px solid var(--border)",
              padding: "8px 6px",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            <div
              style={{
                fontSize: 10,
                fontWeight: 600,
                color: "var(--text-muted)",
                padding: "4px 8px",
                textTransform: "uppercase",
              }}
            >
              选择供应商 ({unifiedProviders.length})
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {unifiedProviders.map((p) => {
                const status = getStatus(p);
                const isSelected = selectedProviderId === p.name;
                const isCurrentActive = local.activeProvider === p.name;

                return (
                  <div
                    key={p.name}
                    onClick={() => {
                      setSelectedProviderId(p.name);
                      setConfiguringModelId(
                        local.providers[p.name]?.defaultModel ||
                          local.providers[p.name]?.modelsConfig?.[0]?.id ||
                          "",
                      );
                      setModelMobileView("detail");
                      setInlineTestStatus({ status: "idle", message: "" });
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "8px 10px",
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
                        title="当前生效模型所在的供应商"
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

              {unifiedProviders.length === 0 && (
                <div
                  style={{
                    padding: "16px 8px",
                    textAlign: "center",
                    color: "var(--text-muted)",
                    fontSize: 11,
                  }}
                >
                  暂无供应商，请点击上方添加
                </div>
              )}
            </div>
          </div>
        )}

        {/* Right Column: Selected Provider Detail */}
        {(isWide || modelMobileView === "detail") && (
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
            {/* Mobile Back Button to list */}
            {!isWide && (
              <button
                type="button"
                onClick={() => setModelMobileView("list")}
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

            {/* Provider Header: Title, Rename, Enable Switch, Delete */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                borderBottom: "1px solid var(--border)",
                paddingBottom: 10,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flex: 1,
                  minWidth: 0,
                }}
              >
                <span style={{ fontSize: 16 }}>⬡</span>
                {!isRenaming ? (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      overflow: "hidden",
                    }}
                  >
                    <span
                      style={{
                        fontSize: 15,
                        fontWeight: 600,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {currentProvider.displayName}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setRenameValue(currentProvider.displayName);
                        setIsRenaming(true);
                      }}
                      title="修改名称"
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--text-muted)",
                        fontSize: 12,
                        cursor: "pointer",
                        padding: 2,
                      }}
                    >
                      ✏️
                    </button>
                  </div>
                ) : (
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input
                      type="text"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSaveRename();
                      }}
                      style={{
                        padding: "3px 8px",
                        fontSize: 13,
                        borderRadius: 4,
                        border: "1px solid var(--primary)",
                        background: "var(--bg)",
                        color: "var(--text)",
                      }}
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={handleSaveRename}
                      style={{
                        padding: "3px 8px",
                        fontSize: 11,
                        background: "var(--primary)",
                        color: "#fff",
                        border: "none",
                        borderRadius: 4,
                        cursor: "pointer",
                      }}
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsRenaming(false)}
                      style={{
                        padding: "3px 8px",
                        fontSize: 11,
                        background: "none",
                        border: "1px solid var(--border)",
                        color: "var(--text)",
                        borderRadius: 4,
                        cursor: "pointer",
                      }}
                    >
                      取消
                    </button>
                  </div>
                )}
              </div>

              {/* Actions: Enable Toggle & Delete */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  flexShrink: 0,
                }}
              >
                <div
                  onClick={() =>
                    updateProviderConfig(currentProvider.name, {
                      enabled: !currentConfig.enabled,
                    })
                  }
                  title={currentConfig.enabled ? "已启用" : "已停用"}
                  style={{
                    width: 36,
                    height: 20,
                    borderRadius: 10,
                    background: currentConfig.enabled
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
                      left: currentConfig.enabled ? 18 : 2,
                      transition: "left 0.2s ease",
                      boxShadow: "0 1px 2px rgba(0,0,0,0.2)",
                    }}
                  />
                </div>

                <button
                  type="button"
                  onClick={() => handleDeleteProvider(currentProvider.name)}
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
                value={currentConfig.baseUrl || ""}
                onChange={(e) =>
                  updateProviderConfig(currentProvider.name, {
                    baseUrl: e.target.value,
                  })
                }
                onBlur={(e) => {
                  if (e.target.value.trim()) {
                    const norm = normalizeBaseUrl(e.target.value);
                    if (norm !== e.target.value) {
                      updateProviderConfig(currentProvider.name, { baseUrl: norm });
                    }
                  }
                }}
                placeholder={getBaseUrlPlaceholder(
                  currentProvider.name,
                  currentConfig.apiFormat,
                )}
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
                value={currentConfig.apiFormat || "openai"}
                onChange={(e) => {
                  const fmt = e.target.value as
                    | "openai"
                    | "anthropic"
                    | "ollama";
                  updateProviderConfig(currentProvider.name, {
                    apiFormat: fmt,
                  });
                  setLocal((prev) => ({
                    ...prev,
                    customProviders: (prev.customProviders || []).map((cp) =>
                      cp.name === currentProvider.name
                        ? { ...cp, apiFormat: fmt }
                        : cp,
                    ),
                  }));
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
                  OpenAI 兼容 (Chat Completions /chat/completions)
                </option>
                <option value="anthropic">
                  Anthropic Messages (/v1/messages)
                </option>
                <option value="ollama">Ollama (/api/chat)</option>
              </select>
            </div>

            {/* API Key */}
            {currentConfig.apiFormat !== "ollama" && (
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
                    value={currentConfig.apiKey || ""}
                    onChange={(e) =>
                      updateProviderConfig(currentProvider.name, {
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

            {/* ======================================================== */}
            {/* 核心亮点：模型参数与推理参数映射 (直接内嵌于页面，所见即所得) */}
            {/* ======================================================== */}
            <div
              style={{
                marginTop: 4,
                padding: "12px 14px",
                background: "var(--bg-secondary)",
                borderRadius: 8,
                border: "1px solid var(--border)",
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <span>🧠</span> 模型参数与推理参数映射
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingModel(null);
                    setIsModelModalOpen(true);
                  }}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 4,
                    background: "var(--bg)",
                    border: "1px solid var(--border)",
                    fontSize: 11,
                    color: "var(--text)",
                    cursor: "pointer",
                  }}
                >
                  + 添加新模型
                </button>
              </div>

              {/* 模型选择与快捷添加 */}
              <div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 4,
                  }}
                >
                  <label
                    style={{
                      fontSize: 12,
                      color: "var(--text-secondary)",
                      fontWeight: 500,
                    }}
                  >
                    配置模型
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowQuickAdd(!showQuickAdd)}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--primary)",
                      fontSize: 11,
                      cursor: "pointer",
                      padding: 0,
                      textDecoration: "underline",
                    }}
                  >
                    {showQuickAdd ? "收起快捷添加" : "+ 快捷添加模型 ID"}
                  </button>
                </div>

                {showQuickAdd && (
                  <div
                    style={{
                      display: "flex",
                      gap: 6,
                      marginBottom: 8,
                      padding: 6,
                      background: "var(--bg)",
                      borderRadius: 6,
                      border: "1px dashed var(--primary)",
                    }}
                  >
                    <input
                      type="text"
                      placeholder="输入模型 ID (如 gpt-4.5 / qwen-max)..."
                      value={quickModelId}
                      onChange={(e) => setQuickModelId(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleQuickAddModel();
                      }}
                      style={{
                        flex: 1,
                        padding: "5px 8px",
                        border: "1px solid var(--border)",
                        borderRadius: 4,
                        background: "var(--bg-secondary)",
                        color: "var(--text)",
                        fontSize: 12,
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleQuickAddModel}
                      style={{
                        padding: "5px 10px",
                        background: "var(--primary)",
                        color: "#fff",
                        border: "none",
                        borderRadius: 4,
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      确定
                    </button>
                  </div>
                )}

                <select
                  value={activeConfiguredModel?.id || ""}
                  onChange={(e) => {
                    setConfiguringModelId(e.target.value);
                    setInlineTestStatus({ status: "idle", message: "" });
                  }}
                  style={{
                    width: "100%",
                    padding: "7px 10px",
                    border: "1px solid var(--border)",
                    borderRadius: 6,
                    background: "var(--bg)",
                    color: "var(--text)",
                    fontSize: 13,
                  }}
                >
                  {(currentConfig.modelsConfig || []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name ? `${m.name} (${m.id})` : m.id}
                      {m.id === currentConfig.defaultModel ? " [默认使用]" : ""}
                    </option>
                  ))}
                </select>
              </div>

              {/* 上下文窗口 & 最大输出 Token */}
              <div style={{ display: "flex", gap: 10 }}>
                <div style={{ flex: 1 }}>
                  <label
                    style={{
                      display: "block",
                      fontSize: 11,
                      color: "var(--text-secondary)",
                      marginBottom: 3,
                    }}
                  >
                    上下文窗口
                  </label>
                  <input
                    type="number"
                    min={1000}
                    value={activeConfiguredModel?.contextWindow ?? 64000}
                    onChange={(e) =>
                      handleUpdateModelField("contextWindow", Number(e.target.value))
                    }
                    placeholder="如 64000"
                    style={{
                      width: "100%",
                      padding: "6px 8px",
                      border: "1px solid var(--border)",
                      borderRadius: 6,
                      background: "var(--bg)",
                      color: "var(--text)",
                      fontSize: 12,
                    }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label
                    style={{
                      display: "block",
                      fontSize: 11,
                      color: "var(--text-secondary)",
                      marginBottom: 3,
                    }}
                  >
                    最大输出 Token
                  </label>
                  <input
                    type="number"
                    min={256}
                    max={16000}
                    value={activeConfiguredModel?.maxTokens ?? 4096}
                    onChange={(e) =>
                      handleUpdateModelField("maxTokens", Number(e.target.value))
                    }
                    placeholder="如 4096"
                    style={{
                      width: "100%",
                      padding: "6px 8px",
                      border: "1px solid var(--border)",
                      borderRadius: 6,
                      background: "var(--bg)",
                      color: "var(--text)",
                      fontSize: 12,
                    }}
                  />
                </div>
              </div>

              {/* 【核心】推理参数映射 (JSON 编辑文本域) */}
              <div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 4,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span
                      style={{
                        fontSize: 12,
                        color: "var(--text-secondary)",
                        fontWeight: 500,
                      }}
                    >
                      推理参数映射 (JSON 编辑文本域)
                    </span>
                    <span
                      title="自定义发送给模型 API 的 JSON 请求参数，如 reasoning_effort、thinking 等，请求时直接合并入 Request Body"
                      style={{
                        color: "var(--text-muted)",
                        fontSize: 12,
                        cursor: "help",
                      }}
                    >
                      &#9432;
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleFormatActiveModelJson}
                    style={{
                      background: "none",
                      border: "none",
                      color: "var(--primary)",
                      fontSize: 11,
                      cursor: "pointer",
                      textDecoration: "underline",
                      padding: 0,
                    }}
                  >
                    格式化 JSON
                  </button>
                </div>

                <textarea
                  rows={6}
                  value={activeConfiguredModel?.reasoningParams || "{\n\n}"}
                  onChange={(e) => handleUpdateModelReasoningParams(e.target.value)}
                  placeholder={'{\n  "reasoning_effort": "medium"\n}'}
                  style={{
                    width: "100%",
                    padding: "8px 10px",
                    borderRadius: 6,
                    border: `1px solid ${inlineJsonError ? "var(--error)" : "var(--border)"}`,
                    background: "var(--bg)",
                    color: "var(--text)",
                    fontFamily: 'Consolas, Monaco, "Courier New", monospace',
                    fontSize: 12,
                    lineHeight: 1.5,
                    resize: "vertical",
                  }}
                />

                {inlineJsonError ? (
                  <div
                    style={{
                      fontSize: 11,
                      color: "var(--error)",
                      marginTop: 4,
                      wordBreak: "break-all",
                    }}
                  >
                    &#9888; {inlineJsonError}
                  </div>
                ) : (
                  <div
                    style={{
                      fontSize: 11,
                      color: "var(--success)",
                      marginTop: 3,
                    }}
                  >
                    ✓ JSON 格式有效，请求时自动合并入 Request Body
                  </div>
                )}

                {/* 原地连通性与参数校验按钮 */}
                <div
                  style={{
                    marginTop: 10,
                    paddingTop: 8,
                    borderTop: "1px dashed var(--border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <button
                    type="button"
                    disabled={inlineTestStatus.status === "testing"}
                    onClick={handleTestActiveInlineConfig}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "6px 12px",
                      borderRadius: 6,
                      background: "var(--bg)",
                      border: "1px solid var(--border)",
                      fontSize: 12,
                      fontWeight: 600,
                      color: "var(--text)",
                      cursor:
                        inlineTestStatus.status === "testing"
                          ? "not-allowed"
                          : "pointer",
                      boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
                    }}
                  >
                    <span>⚡</span>
                    {inlineTestStatus.status === "testing"
                      ? "正在测试当前配置..."
                      : "测试当前模型与参数连通性"}
                  </button>

                  <div style={{ flex: 1, textAlign: "right" }}>
                    {inlineTestStatus.status === "testing" && (
                      <span style={{ fontSize: 11, color: "var(--warning)" }}>
                        测速中...
                      </span>
                    )}
                    {inlineTestStatus.status === "success" && (
                      <span
                        style={{
                          fontSize: 12,
                          color: "var(--success)",
                          fontWeight: 600,
                        }}
                      >
                        ✓ {inlineTestStatus.message}
                      </span>
                    )}
                    {inlineTestStatus.status === "error" && (
                      <span
                        style={{
                          fontSize: 12,
                          color: "var(--error)",
                          fontWeight: 500,
                        }}
                        title={inlineTestStatus.message}
                      >
                        ✕ {inlineTestStatus.message}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Model List Cards Overview */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginTop: 4,
                borderTop: "1px solid var(--border)",
                paddingTop: 10,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                全部模型 ({currentConfig.modelsConfig?.length || 0})
              </div>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                点击卡片设为当前默认
              </span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {(currentConfig.modelsConfig || []).map((model) => {
                const isSelected = activeConfiguredModel?.id === model.id;
                const isCurrentActive =
                  local.activeProvider === currentProvider.name &&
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
                    onClick={() => {
                      setConfiguringModelId(model.id);
                      setLocal((prev) => ({
                        ...prev,
                        activeProvider: currentProvider.name,
                        activeModel: model.id,
                      }));
                      updateProviderConfig(currentProvider.name, {
                        defaultModel: model.id,
                      });
                      showToast?.(`已设为当前总结模型: ${model.id}`);
                    }}
                    style={{
                      padding: "8px 12px",
                      borderRadius: 8,
                      border: `1px solid ${isSelected ? "var(--primary)" : "var(--border)"}`,
                      background: isSelected
                        ? "var(--primary-light)"
                        : "var(--bg)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      cursor: "pointer",
                      transition: "all 0.15s ease",
                    }}
                  >
                    {/* Left: Model Name & Badges */}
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
                          fontWeight: isSelected ? 600 : 500,
                          color: isSelected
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
                        {isCurrentActive && (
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

                      <button
                        type="button"
                        onClick={() => {
                          setEditingModel(model);
                          setIsModelModalOpen(true);
                        }}
                        title="高级配置"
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

              {(!currentConfig.modelsConfig ||
                currentConfig.modelsConfig.length === 0) && (
                <div
                  style={{
                    padding: "16px",
                    textAlign: "center",
                    color: "var(--text-muted)",
                    fontSize: 12,
                  }}
                >
                  暂无模型，点击上方 “+ 添加新模型”
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Save Settings */}
      <div style={{ marginTop: 6, display: "flex", gap: 8 }}>
        <button
          type="button"
          onClick={() => {
            onSave(local, false);
            showToast?.("大模型配置已成功保存！");
          }}
          style={{
            flex: 1,
            padding: "10px 0",
            background: "var(--primary)",
            border: "none",
            borderRadius: 8,
            color: "#fff",
            fontSize: 14,
            fontWeight: 600,
            cursor: "pointer",
            boxShadow: "0 4px 12px rgba(251, 114, 153, 0.25)",
          }}
        >
          &#128190; 保存大模型配置
        </button>
        <button
          type="button"
          onClick={() => {
            onSave(local, true);
          }}
          style={{
            padding: "10px 14px",
            background: "var(--bg-secondary)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            color: "var(--text)",
            fontSize: 13,
            fontWeight: 500,
            cursor: "pointer",
          }}
          title="保存后直接返回视频摘要主视图"
        >
          保存并返回摘要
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

      {/* Add Custom Provider Modal with Preset Templates */}
      {showAddModal && (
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
            if (e.target === e.currentTarget) setShowAddModal(false);
          }}
        >
          <div
            className="animate-fadeIn"
            style={{
              background: "var(--bg)",
              borderRadius: 12,
              border: "1px solid var(--border)",
              width: "100%",
              maxWidth: 460,
              maxHeight: "90vh",
              overflowY: "auto",
              padding: 18,
              display: "flex",
              flexDirection: "column",
              gap: 14,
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
              <span>+ 添加模型供应商</span>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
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

            {/* Quick Preset Templates Selection */}
            <div>
              <div
                style={{
                  fontSize: 12,
                  color: "var(--text-secondary)",
                  marginBottom: 6,
                  fontWeight: 500,
                }}
              >
                快速预设模板 (点击一键预填配置)
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))",
                  gap: 6,
                }}
              >
                {PROVIDER_TEMPLATES.map((tpl) => {
                  const isChosen = selectedTemplate === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleSelectTemplate(tpl)}
                      style={{
                        padding: "6px 8px",
                        borderRadius: 6,
                        border: `1px solid ${isChosen ? "var(--primary)" : "var(--border)"}`,
                        background: isChosen
                          ? "var(--primary-light)"
                          : "var(--bg-secondary)",
                        color: isChosen ? "var(--primary-dark)" : "var(--text)",
                        fontSize: 12,
                        fontWeight: isChosen ? 600 : 400,
                        cursor: "pointer",
                        textAlign: "left",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        transition: "all 0.15s ease",
                      }}
                    >
                      {tpl.displayName}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Form Fields */}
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
                供应商名称 *
              </label>
              <input
                type="text"
                value={newProviderForm.name}
                onChange={(e) =>
                  setNewProviderForm({
                    ...newProviderForm,
                    name: e.target.value,
                  })
                }
                placeholder="如 DeepSeek"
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
                  fontWeight: 500,
                }}
              >
                API 格式
              </label>
              <select
                value={newProviderForm.apiFormat}
                onChange={(e) =>
                  setNewProviderForm({
                    ...newProviderForm,
                    apiFormat: e.target.value as any,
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
                  OpenAI 兼容 (Chat Completions /chat/completions)
                </option>
                <option value="anthropic">
                  Anthropic Messages (/v1/messages)
                </option>
                <option value="ollama">Ollama (/api/chat)</option>
              </select>
            </div>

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
                value={newProviderForm.baseUrl}
                onChange={(e) =>
                  setNewProviderForm({
                    ...newProviderForm,
                    baseUrl: e.target.value,
                  })
                }
                placeholder="https://api.openai.com/v1"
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

            {newProviderForm.apiFormat !== "ollama" && (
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
                <input
                  type="password"
                  value={newProviderForm.apiKey}
                  onChange={(e) =>
                    setNewProviderForm({
                      ...newProviderForm,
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
            )}

            <div
              style={{
                fontSize: 11,
                color: "var(--text-muted)",
              }}
            >
              已为此模板预置 {newProviderForm.modelsConfig.length} 个常用模型，添加后可随时增删或配置推理参数。
            </div>

            {/* Modal Actions */}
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
                onClick={() => setShowAddModal(false)}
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
                onClick={handleConfirmAddProvider}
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
                确认添加
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
