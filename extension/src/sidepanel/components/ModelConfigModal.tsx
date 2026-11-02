import React, { useState, useEffect } from "react";
import type { ModelItemConfig } from "../../shared/types/settings";

interface Props {
  isOpen: boolean;
  model: ModelItemConfig | null;
  onSave: (model: ModelItemConfig) => void;
  onClose: () => void;
}

export default function ModelConfigModal({
  isOpen,
  model,
  onSave,
  onClose,
}: Props) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [smartConfig, setSmartConfig] = useState(true);
  const [contextWindow, setContextWindow] = useState(128000);
  const [maxTokens, setMaxTokens] = useState(4096);
  const [showAdvanced, setShowAdvanced] = useState(true);

  // Capabilities
  const [structuredOutput, setStructuredOutput] = useState(true);
  const [webSearch, setWebSearch] = useState(false);
  const [systemMessage, setSystemMessage] = useState(true);

  // Reasoning levels
  const [reasoningLevels, setReasoningLevels] = useState<string[]>([
    "disabled",
    "enabled",
  ]);
  const [newLevel, setNewLevel] = useState("");
  const [isAddingLevel, setIsAddingLevel] = useState(false);

  // Reasoning params (JSON string)
  const [reasoningParams, setReasoningParams] = useState("{\n\n}");
  const [jsonError, setJsonError] = useState<string | null>(null);

  useEffect(() => {
    if (model) {
      setId(model.id || "");
      setName(model.name || "");
      setSmartConfig(model.smartConfig ?? true);
      setContextWindow(model.contextWindow || 128000);
      setMaxTokens(model.maxTokens || 4096);
      setStructuredOutput(model.capabilities?.structuredOutput ?? true);
      setWebSearch(model.capabilities?.webSearch ?? false);
      setSystemMessage(model.capabilities?.systemMessage ?? true);
      setReasoningLevels(model.reasoningLevels || ["disabled", "enabled"]);
      setReasoningParams(model.reasoningParams || "{\n\n}");
      setJsonError(null);
    } else {
      setId("");
      setName("");
      setSmartConfig(true);
      setContextWindow(128000);
      setMaxTokens(4096);
      setStructuredOutput(true);
      setWebSearch(false);
      setSystemMessage(true);
      setReasoningLevels(["disabled", "enabled"]);
      setReasoningParams("{\n\n}");
      setJsonError(null);
    }
  }, [model, isOpen]);

  if (!isOpen) return null;

  const handleParamsChange = (val: string) => {
    setReasoningParams(val);
    const trimmed = val.trim();
    if (!trimmed || trimmed === "{}") {
      setJsonError(null);
      return;
    }
    try {
      JSON.parse(val);
      setJsonError(null);
    } catch (e) {
      setJsonError(e instanceof Error ? e.message : "JSON 格式无效");
    }
  };

  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(reasoningParams);
      setReasoningParams(JSON.stringify(parsed, null, 2));
      setJsonError(null);
    } catch {
      // ignore
    }
  };

  const handleAddLevel = () => {
    if (!newLevel.trim()) {
      setIsAddingLevel(false);
      return;
    }
    if (!reasoningLevels.includes(newLevel.trim())) {
      setReasoningLevels([...reasoningLevels, newLevel.trim()]);
    }
    setNewLevel("");
    setIsAddingLevel(false);
  };

  const handleRemoveLevel = (lvl: string) => {
    setReasoningLevels(reasoningLevels.filter((l) => l !== lvl));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!id.trim()) return;

    if (jsonError) {
      alert("请先修正推理参数映射中的 JSON 格式错误");
      return;
    }

    onSave({
      id: id.trim(),
      name: name.trim() || id.trim(),
      smartConfig,
      contextWindow: Number(contextWindow) || 128000,
      maxTokens: Number(maxTokens) || 4096,
      capabilities: {
        structuredOutput,
        webSearch,
        systemMessage,
      },
      reasoningLevels,
      reasoningParams: reasoningParams.trim() || "{}",
      enabled: model?.enabled ?? true,
    });
    onClose();
  };

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: "rgba(0, 0, 0, 0.65)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9999,
        padding: 12,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="animate-fadeIn"
        style={{
          background: "var(--bg)",
          borderRadius: 12,
          border: "1px solid var(--border)",
          width: "100%",
          maxWidth: 480,
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 16px 36px rgba(0, 0, 0, 0.35)",
          color: "var(--text)",
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: "14px 18px",
            borderBottom: "1px solid var(--border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ fontWeight: 600, fontSize: 15 }}>
            {model ? "编辑模型配置" : "添加模型配置"}
          </div>
          <button
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              color: "var(--text-muted)",
              fontSize: 18,
              cursor: "pointer",
              padding: "4px 8px",
              lineHeight: 1,
            }}
          >
            &#10005;
          </button>
        </div>

        {/* Modal Body */}
        <form
          onSubmit={handleSubmit}
          style={{
            padding: "16px 18px",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
          {/* 智能配置 */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "8px 12px",
              background: "var(--bg-secondary)",
              borderRadius: 8,
              border: "1px solid var(--border)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 500 }}>智能配置</span>
              <span
                title="开启后将根据字幕长度自动匹配最佳分块与输出策略"
                style={{
                  color: "var(--text-muted)",
                  fontSize: 12,
                  cursor: "help",
                }}
              >
                &#9432;
              </span>
            </div>
            <div
              onClick={() => setSmartConfig(!smartConfig)}
              style={{
                width: 38,
                height: 20,
                borderRadius: 10,
                background: smartConfig ? "var(--primary)" : "var(--border)",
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
                  left: smartConfig ? 20 : 2,
                  transition: "left 0.2s ease",
                  boxShadow: "0 1px 2px rgba(0,0,0,0.2)",
                }}
              />
            </div>
          </div>

          {/* 模型 ID */}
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
              模型 ID <span style={{ color: "var(--error)" }}>*</span>
            </label>
            <input
              type="text"
              required
              value={id}
              onChange={(e) => setId(e.target.value)}
              placeholder="如 gemini-3.6-flash, deepseek-chat"
              style={{
                width: "100%",
                padding: "8px 10px",
                border: "1px solid var(--border)",
                borderRadius: 6,
                background: "var(--bg-secondary)",
                color: "var(--text)",
                fontSize: 13,
              }}
            />
          </div>

          {/* 模型显示名称 */}
          <div>
            <label
              style={{
                display: "block",
                fontSize: 12,
                color: "var(--text-secondary)",
                marginBottom: 4,
              }}
            >
              显示别名 (可选)
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="便于在列表中识别，如 Gemini 3.6 Flash"
              style={{
                width: "100%",
                padding: "8px 10px",
                border: "1px solid var(--border)",
                borderRadius: 6,
                background: "var(--bg-secondary)",
                color: "var(--text)",
                fontSize: 13,
              }}
            />
          </div>

          {/* 上下文窗口 */}
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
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
                上下文窗口
              </label>
              <span
                title="模型支持的最大上下文大小，决定长视频字幕切块的最佳容量"
                style={{
                  color: "var(--text-muted)",
                  fontSize: 12,
                  cursor: "help",
                }}
              >
                &#9432;
              </span>
            </div>
            <input
              type="number"
              min={1000}
              value={contextWindow}
              onChange={(e) => setContextWindow(Number(e.target.value))}
              placeholder="如 128000, 1000000"
              style={{
                width: "100%",
                padding: "8px 10px",
                border: "1px solid var(--border)",
                borderRadius: 6,
                background: "var(--bg-secondary)",
                color: "var(--text)",
                fontSize: 13,
              }}
            />
          </div>

          {/* 最大输出 Token */}
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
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
                最大输出 Token
              </label>
              <span
                title="单次生成章节笔记的长度上限，防止超长总结被截断"
                style={{
                  color: "var(--text-muted)",
                  fontSize: 12,
                  cursor: "help",
                }}
              >
                &#9432;
              </span>
            </div>
            <input
              type="number"
              min={256}
              max={16000}
              value={maxTokens}
              onChange={(e) => setMaxTokens(Number(e.target.value))}
              placeholder="如 4096, 8192"
              style={{
                width: "100%",
                padding: "8px 10px",
                border: "1px solid var(--border)",
                borderRadius: 6,
                background: "var(--bg-secondary)",
                color: "var(--text)",
                fontSize: 13,
              }}
            />
          </div>

          {/* 高级配置 Collapsible */}
          <div
            style={{
              border: "1px solid var(--border)",
              borderRadius: 8,
              overflow: "hidden",
            }}
          >
            <div
              onClick={() => setShowAdvanced(!showAdvanced)}
              style={{
                padding: "10px 14px",
                background: "var(--bg-secondary)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                cursor: "pointer",
                fontWeight: 500,
                fontSize: 13,
              }}
            >
              <span>{showAdvanced ? "▾" : "▸"} 高级配置</span>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                {showAdvanced ? "收起" : "展开"}
              </span>
            </div>

            {showAdvanced && (
              <div
                style={{
                  padding: "12px 14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                  background: "var(--bg)",
                }}
              >
                {/* 模型能力 */}
                <div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      marginBottom: 8,
                    }}
                  >
                    <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      模型能力
                    </span>
                    <span
                      title="控制发送给 API 的格式指令"
                      style={{
                        color: "var(--text-muted)",
                        fontSize: 12,
                        cursor: "help",
                      }}
                    >
                      &#9432;
                    </span>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={structuredOutput}
                        onChange={(e) => setStructuredOutput(e.target.checked)}
                      />
                      结构化输出
                    </label>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={webSearch}
                        onChange={(e) => setWebSearch(e.target.checked)}
                      />
                      原生联网搜索
                    </label>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={systemMessage}
                        onChange={(e) => setSystemMessage(e.target.checked)}
                      />
                      对话中系统消息
                    </label>
                  </div>
                </div>

                {/* 推理等级 */}
                <div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      marginBottom: 6,
                    }}
                  >
                    <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      推理等级 (从低到高)
                    </span>
                    <span
                      title="预置的推理思考档位标签"
                      style={{
                        color: "var(--text-muted)",
                        fontSize: 12,
                        cursor: "help",
                      }}
                    >
                      &#9432;
                    </span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 6,
                    }}
                  >
                    {reasoningLevels.map((lvl) => (
                      <span
                        key={lvl}
                        style={{
                          padding: "3px 8px",
                          borderRadius: 12,
                          background: "var(--bg-secondary)",
                          border: "1px solid var(--border)",
                          fontSize: 11,
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                        }}
                      >
                        {lvl}
                        <button
                          type="button"
                          onClick={() => handleRemoveLevel(lvl)}
                          style={{
                            background: "none",
                            border: "none",
                            color: "var(--text-muted)",
                            cursor: "pointer",
                            padding: 0,
                            fontSize: 12,
                            lineHeight: 1,
                          }}
                        >
                          &times;
                        </button>
                      </span>
                    ))}
                    {!isAddingLevel ? (
                      <button
                        type="button"
                        onClick={() => setIsAddingLevel(true)}
                        style={{
                          padding: "3px 8px",
                          borderRadius: 12,
                          background: "var(--bg-secondary)",
                          border: "1px dashed var(--border)",
                          color: "var(--text-secondary)",
                          fontSize: 11,
                          cursor: "pointer",
                        }}
                      >
                        +
                      </button>
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <input
                          type="text"
                          value={newLevel}
                          onChange={(e) => setNewLevel(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddLevel();
                            }
                          }}
                          placeholder="档位名称"
                          style={{
                            width: 70,
                            padding: "2px 6px",
                            fontSize: 11,
                            borderRadius: 4,
                            border: "1px solid var(--primary)",
                            background: "var(--bg)",
                            color: "var(--text)",
                          }}
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={handleAddLevel}
                          style={{
                            padding: "2px 6px",
                            fontSize: 10,
                            background: "var(--primary)",
                            color: "#fff",
                            border: "none",
                            borderRadius: 4,
                          }}
                        >
                          确定
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* 推理参数映射 */}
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
                        推理参数映射
                      </span>
                      <span
                        title="自定义发送给模型 API 的 JSON 请求参数，如 reasoning_effort、thinking 等，将直接合并入请求 Body"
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
                      onClick={handleFormatJson}
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--primary)",
                        fontSize: 11,
                        cursor: "pointer",
                        textDecoration: "underline",
                      }}
                    >
                      格式化 JSON
                    </button>
                  </div>
                  <textarea
                    rows={6}
                    value={reasoningParams}
                    onChange={(e) => handleParamsChange(e.target.value)}
                    placeholder={'{\n  "reasoning_effort": "medium"\n}'}
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      borderRadius: 6,
                      border: `1px solid ${jsonError ? "var(--error)" : "var(--border)"}`,
                      background: "var(--bg-secondary)",
                      color: "var(--text)",
                      fontFamily: 'Consolas, Monaco, "Courier New", monospace',
                      fontSize: 12,
                      lineHeight: 1.5,
                      resize: "vertical",
                    }}
                  />
                  {jsonError ? (
                    <div
                      style={{
                        fontSize: 11,
                        color: "var(--error)",
                        marginTop: 4,
                        wordBreak: "break-all",
                      }}
                    >
                      &#9888; {jsonError}
                    </div>
                  ) : (
                    <div
                      style={{
                        fontSize: 11,
                        color: "var(--text-muted)",
                        marginTop: 2,
                      }}
                    >
                      透传至请求 Body 的自定义 JSON 参数
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Modal Actions */}
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 10,
              marginTop: 10,
            }}
          >
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: "7px 16px",
                borderRadius: 6,
                border: "1px solid var(--border)",
                background: "var(--bg-secondary)",
                color: "var(--text)",
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              取消
            </button>
            <button
              type="submit"
              style={{
                padding: "7px 20px",
                borderRadius: 6,
                border: "none",
                background: "var(--primary)",
                color: "#fff",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              保存配置
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
