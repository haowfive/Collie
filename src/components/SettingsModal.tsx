import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Cpu,
  FolderGit2,
  KeyRound,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Sliders,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../services/bridge";
import { useCollieStore } from "../stores/useCollieStore";
import type {
  AppSettings,
  ProjectConfig,
  RemoteProjectOption,
  SourceAccount,
  WeeklyTemplate,
} from "../types/collie";

type SettingsTab = "accounts" | "ai" | "general";

export function SettingsModal() {
  const showSettings = useCollieStore((s) => s.showSettings);
  const settingsTab = useCollieStore((s) => s.settingsTab);
  const settings = useCollieStore((s) => s.settings);
  const snapshots = useCollieStore((s) => s.snapshots);
  const setShowSettings = useCollieStore((s) => s.setShowSettings);
  const saveSettings = useCollieStore((s) => s.saveSettings);
  const reloadSettingsOnly = useCollieStore((s) => s.reloadSettingsOnly);
  const showToast = useCollieStore((s) => s.showToast);

  const [tab, setTab] = useState<SettingsTab>("accounts");
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);

  const [editingAccount, setEditingAccount] = useState<SourceAccount | null>(null);
  const [accountTokenInput, setAccountTokenInput] = useState("");
  const [testingAccountId, setTestingAccountId] = useState<string | null>(null);

  const [browseAccountId, setBrowseAccountId] = useState<string>("");
  const [remoteSearch, setRemoteSearch] = useState("");
  const [remoteProjects, setRemoteProjects] = useState<RemoteProjectOption[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);

  const [genericApiKeyInput, setGenericApiKeyInput] = useState("");
  const [savingApiKey, setSavingApiKey] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [aiStatus, setAiStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const modelPickerRef = useRef<HTMLDivElement>(null);
  const modelSearchRef = useRef<HTMLInputElement>(null);

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (showSettings && settings && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setTab(settingsTab);
      setDraft(structuredClone(settings));
      setEditingAccount(null);
      setAccountTokenInput("");
      setBrowseAccountId(settings.accounts[0]?.id ?? "");
      setRemoteProjects([]);
      setGenericApiKeyInput("");
      setAiStatus(null);
      setModelPickerOpen(false);
      setModelQuery("");
      setSelectedTemplateId(settings.weeklyReport.templates[0]?.id ?? "");
    } else if (!showSettings) {
      wasOpenRef.current = false;
    }
  }, [showSettings, settings, settingsTab]);

  useEffect(() => {
    if (!modelPickerOpen) {
      setModelQuery("");
      return;
    }
    const onOutside = (e: MouseEvent) => {
      if (
        modelPickerRef.current &&
        !modelPickerRef.current.contains(e.target as Node)
      ) {
        setModelPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setModelPickerOpen(false);
      }
    };
    const t = setTimeout(() => modelSearchRef.current?.focus(), 20);
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [modelPickerOpen]);

  const aiProvider = draft?.ai.provider === "codex" ? "codex" : "openai";

  const fetchedModels = useMemo(
    () =>
      aiProvider === "codex"
        ? draft?.ai.codexAvailableModels ?? []
        : draft?.ai.availableModels ?? [],
    [aiProvider, draft?.ai.codexAvailableModels, draft?.ai.availableModels]
  );

  const selectedModel =
    aiProvider === "codex"
      ? draft?.ai.codexModel ?? ""
      : draft?.ai.genericModel ?? "";

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return fetchedModels;
    return fetchedModels.filter((m) => m.toLowerCase().includes(q));
  }, [fetchedModels, modelQuery]);

  if (!showSettings || !draft) return null;

  const handleToggleDemoMode = async (nextDemoMode: boolean) => {
    const saved = await saveSettings({ ...draft, demoMode: nextDemoMode }, true);
    if (saved) {
      setDraft(structuredClone(saved));
      setEditingAccount(null);
      setAccountTokenInput("");
      setBrowseAccountId(saved.accounts[0]?.id ?? "");
      setRemoteProjects([]);
      showToast(
        nextDemoMode
          ? "已切换到演示模式"
          : "已退出演示模式，已加载你的真实账号配置",
        "info"
      );
    }
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      let nextDraft = draft;
      if (genericApiKeyInput.trim()) {
        await api.saveGenericAiKey(genericApiKeyInput.trim());
        nextDraft = {
          ...draft,
          ai: { ...draft.ai, genericHasApiKey: true },
        };
        setDraft(nextDraft);
        setGenericApiKeyInput("");
      }
      const saved = await saveSettings(nextDraft, true);
      if (saved) {
        showToast("设置已保存并同步", "success");
        setShowSettings(false);
      }
    } catch (err) {
      showToast(
        `保存设置失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  const handleStartNewAccount = () => {
    setEditingAccount({
      id: `acc-${Date.now().toString(36)}`,
      name: "公司内网 GitLab",
      provider: "gitlab",
      baseUrl: "http://10.52.3.188",
      username: null,
      userId: null,
      avatarUrl: null,
      insecureTls: false,
      timeoutSecs: 3,
      hasToken: false,
    });
    setAccountTokenInput("");
  };

  const handleSaveAccount = async () => {
    if (!editingAccount || !editingAccount.baseUrl.trim()) return;
    try {
      const saved = await api.saveAccount({
        account: {
          ...editingAccount,
          baseUrl: editingAccount.baseUrl.trim().replace(/\/+$/, ""),
          name: editingAccount.name.trim() || "GitLab",
        },
        token: accountTokenInput.trim() || null,
      });
      const fresh = await reloadSettingsOnly();
      if (fresh) {
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                demoMode: fresh.demoMode,
                accounts: fresh.accounts,
                projects: fresh.projects,
              }
            : structuredClone(fresh)
        );
      } else {
        setDraft((prev) => {
          if (!prev) return prev;
          const exists = prev.accounts.some((a) => a.id === saved.id);
          return {
            ...prev,
            demoMode: false,
            accounts: exists
              ? prev.accounts.map((a) => (a.id === saved.id ? saved : a))
              : [...prev.accounts.filter((a) => !a.id.startsWith("demo-")), saved],
          };
        });
      }
      setBrowseAccountId(saved.id);
      setRemoteProjects([]);
      setEditingAccount(null);
      setAccountTokenInput("");
      showToast("账号已保存，Token 已存入钥匙串", "success");
    } catch (err) {
      showToast(
        `保存账号失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    }
  };

  const handleDeleteAccount = async (accountId: string) => {
    try {
      await api.deleteAccount(accountId);
      const fresh = await reloadSettingsOnly();
      if (fresh) {
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                demoMode: fresh.demoMode,
                accounts: fresh.accounts,
                projects: fresh.projects,
              }
            : structuredClone(fresh)
        );
        setBrowseAccountId(fresh.accounts[0]?.id ?? "");
      } else {
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                accounts: prev.accounts.filter((a) => a.id !== accountId),
                projects: prev.projects.filter((p) => p.accountId !== accountId),
              }
            : prev
        );
      }
      setRemoteProjects([]);
      showToast(
        accountId.startsWith("demo-")
          ? "已退出演示模式并加载真实账号"
          : "已删除账号",
        "info"
      );
    } catch (err) {
      showToast(
        `删除账号失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    }
  };

  const handleTestAccount = async (accountId: string) => {
    setTestingAccountId(accountId);
    try {
      const verified = await api.testAccountConnection(accountId);
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              accounts: prev.accounts.map((a) =>
                a.id === verified.id ? verified : a
              ),
            }
          : prev
      );
      showToast(
        `连接成功：${verified.username || verified.name}`,
        "success"
      );
    } catch (err) {
      showToast(
        `连接测试失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setTestingAccountId(null);
    }
  };

  const handleFetchRemoteProjects = async () => {
    if (!browseAccountId) return;
    setLoadingRemote(true);
    try {
      const list = await api.listRemoteProjects(browseAccountId, remoteSearch);
      setRemoteProjects(list);
    } catch (err) {
      showToast(
        `拉取远端项目失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setLoadingRemote(false);
    }
  };

  const handleAddRemoteProject = (remote: RemoteProjectOption) => {
    const exists = draft.projects.some(
      (p) =>
        p.accountId === browseAccountId && p.remoteProjectId === remote.id
    );
    if (exists) {
      showToast("该项目已在配置列表中", "info");
      return;
    }
    const newProj: ProjectConfig = {
      id: `proj-${browseAccountId}-${remote.id}`,
      accountId: browseAccountId,
      remoteProjectId: remote.id,
      name: remote.name,
      pathWithNamespace: remote.pathWithNamespace,
      webUrl: remote.webUrl,
      role: "participant",
      defaultBoardId: null,
      reviewLabelPrefix: "review::",
      reviewLabels: [
        "review::pending",
        "review::running",
        "review::changes-requested",
        "review::approved",
      ],
      doneLabels: [],
      enabled: true,
    };
    setDraft((prev) =>
      prev ? { ...prev, projects: [...prev.projects, newProj] } : prev
    );
    showToast(`已添加项目「${remote.name}」，请记得保存设置`, "success");
  };

  const updateProject = (id: string, patch: Partial<ProjectConfig>) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            projects: prev.projects.map((p) =>
              p.id === id ? { ...p, ...patch } : p
            ),
          }
        : prev
    );
  };

  const handleSaveGenericApiKey = async () => {
    if (!genericApiKeyInput.trim()) return;
    setSavingApiKey(true);
    try {
      await api.saveGenericAiKey(genericApiKeyInput.trim());
      setDraft((prev) =>
        prev
          ? { ...prev, ai: { ...prev.ai, genericHasApiKey: true } }
          : prev
      );
      setGenericApiKeyInput("");
      showToast("API Key 已存入钥匙串", "success");
    } catch (err) {
      showToast(
        `保存 API Key 失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setSavingApiKey(false);
    }
  };

  const applyFetchedModels = (models: string[], targetProvider: "openai" | "codex") => {
    setDraft((prev) => {
      if (!prev) return prev;
      if (targetProvider === "codex") {
        const cur = prev.ai.codexModel ?? "";
        const keepCurrent = cur && models.includes(cur);
        return {
          ...prev,
          ai: {
            ...prev.ai,
            codexAvailableModels: models,
            codexModel: keepCurrent ? cur : models[0] ?? cur,
          },
        };
      }
      const keepCurrent =
        prev.ai.genericModel && models.includes(prev.ai.genericModel);
      const nextModel = keepCurrent
        ? prev.ai.genericModel
        : models[0] ?? prev.ai.genericModel;
      return {
        ...prev,
        ai: {
          ...prev.ai,
          availableModels: models,
          genericModel: nextModel,
        },
      };
    });
  };

  const handleSwitchAiProvider = (next: "openai" | "codex") => {
    setAiStatus(null);
    setModelPickerOpen(false);
    setModelQuery("");
    setDraft((prev) =>
      prev ? { ...prev, ai: { ...prev.ai, provider: next } } : prev
    );
    if (
      next === "codex" &&
      (draft.ai.codexAvailableModels?.length ?? 0) === 0 &&
      !fetchingModels
    ) {
      void handleFetchModelsForProvider("codex", false);
    }
  };

  const handleFetchModelsForProvider = async (
    targetProvider: "openai" | "codex",
    openDropdown = true
  ) => {
    if (fetchingModels) return;
    if (targetProvider === "openai" && !draft.ai.genericBaseUrl.trim()) return;
    setFetchingModels(true);
    setAiStatus(null);
    try {
      const models =
        targetProvider === "codex"
          ? await api.fetchCodexModels()
          : await api.fetchAiModels(
              draft.ai.genericBaseUrl.trim(),
              genericApiKeyInput.trim() || null
            );
      applyFetchedModels(models, targetProvider);
      setAiStatus({
        ok: true,
        message:
          targetProvider === "codex"
            ? `已从本机 Codex 配置读取 ${models.length} 个可用模型`
            : `已拉取 ${models.length} 个可用模型，请从下拉列表选择`,
      });
      if (openDropdown) {
        setModelPickerOpen(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAiStatus({ ok: false, message: msg });
      showToast(`拉取模型失败：${msg}`, "error");
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestAiConnection = async () => {
    if (testingAi) return;
    if (aiProvider === "openai" && !draft.ai.genericBaseUrl.trim()) return;
    setTestingAi(true);
    setAiStatus(null);
    try {
      const res =
        aiProvider === "codex"
          ? await api.testCodexConnection(
              (draft.ai.codexModel ?? "").trim() || null
            )
          : await api.testAiConnection(
              draft.ai.genericBaseUrl.trim(),
              genericApiKeyInput.trim() || null,
              draft.ai.genericModel.trim() || null
            );
      if (res.models.length > 0) {
        applyFetchedModels(res.models, aiProvider);
      }
      setAiStatus({ ok: res.ok, message: res.message });
      showToast(res.message, "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAiStatus({ ok: false, message: msg });
      showToast(`连接测试失败：${msg}`, "error");
    } finally {
      setTestingAi(false);
    }
  };

  const activeTemplate =
    draft.weeklyReport.templates.find((t) => t.id === selectedTemplateId) ??
    draft.weeklyReport.templates[0] ??
    null;

  const updateTemplate = (id: string, patch: Partial<WeeklyTemplate>) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            weeklyReport: {
              ...prev.weeklyReport,
              templates: prev.weeklyReport.templates.map((t) =>
                t.id === id ? { ...t, ...patch } : t
              ),
            },
          }
        : prev
    );
  };

  const addTemplate = () => {
    const created: WeeklyTemplate = {
      id: `tpl-${Date.now().toString(36)}`,
      name: "自定义周报模板",
      content: "## 本周完成\n- \n\n## 下周计划\n- ",
    };
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            weeklyReport: {
              ...prev.weeklyReport,
              templates: [...prev.weeklyReport.templates, created],
            },
          }
        : prev
    );
    setSelectedTemplateId(created.id);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
      style={{ background: "var(--collie-backdrop)" }}
      onClick={() => setShowSettings(false)}
    >
      <div
        className="glass-popover w-full max-w-4xl rounded-2xl overflow-hidden flex flex-col h-[84vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-6 py-5 border-b flex items-center justify-between"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">
            Collie 设置
          </h2>
          <button
            type="button"
            onClick={() => setShowSettings(false)}
            className="collie-ghost w-8 h-8 rounded-lg flex items-center justify-center"
            aria-label="关闭"
          >
            <X className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>

        {/* Navigation + Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <nav
            className="w-48 shrink-0 border-r p-3 space-y-1"
            style={{
              borderColor: "var(--collie-border)",
              background: "var(--collie-glass-subtle)",
            }}
          >
            {(
              [
                { id: "accounts", label: "账号与项目", Icon: FolderGit2 },
                { id: "ai", label: "AI 与周报", Icon: Cpu },
                { id: "general", label: "通用", Icon: Sliders },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className="w-full h-9 px-3 rounded-lg flex items-center gap-2.5 text-[13.5px] font-medium transition-colors"
                style={{
                  background:
                    tab === id ? "var(--collie-accent-soft)" : "transparent",
                  color:
                    tab === id
                      ? "var(--collie-accent-text)"
                      : "var(--collie-text-secondary)",
                }}
              >
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                {label}
              </button>
            ))}
          </nav>

          <div className="flex-1 min-w-0 overflow-y-auto collie-scroll p-6 space-y-7 text-[13.5px]">
            {/* TAB 1: 账号与项目 */}
            {tab === "accounts" && (
              <>
                {draft.demoMode && (
                  <div
                    className="rounded-xl px-4 py-3 flex items-center justify-between gap-3 border"
                    style={{
                      background: "var(--collie-warning-soft)",
                      borderColor: "var(--collie-border)",
                    }}
                  >
                    <div className="min-w-0">
                      <div
                        className="text-[13.5px] font-medium"
                        style={{ color: "var(--collie-warning)" }}
                      >
                        当前处于演示模式
                      </div>
                      <div
                        className="text-[12.5px] mt-0.5"
                        style={{ color: "var(--collie-text-secondary)" }}
                      >
                        下方展示的是内置示例账号；退出后即可管理并同步你的真实 GitLab 账号。
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleDemoMode(false)}
                      className="glass-btn-primary h-8 px-3 rounded-lg text-[12.5px] font-medium shrink-0"
                    >
                      退出演示模式
                    </button>
                  </div>
                )}

                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[15px] font-semibold">GitLab 账号</h3>
                    <button
                      type="button"
                      onClick={handleStartNewAccount}
                      className="collie-ghost h-8 px-3 rounded-lg inline-flex items-center gap-1.5 text-[13px] font-medium"
                      style={{ color: "var(--collie-accent-text)" }}
                    >
                      <Plus className="w-4 h-4" strokeWidth={1.6} />
                      添加账号
                    </button>
                  </div>

                  {draft.accounts.length > 0 && (
                    <div
                      className="divide-y border-y"
                      style={{ borderColor: "var(--collie-border)" }}
                    >
                      {draft.accounts.map((acc) => (
                        <div
                          key={acc.id}
                          className="py-3.5 flex items-center justify-between gap-3"
                          style={{ borderColor: "var(--collie-border)" }}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2.5">
                              <span className="font-medium text-[14px]">
                                {acc.name}
                              </span>
                              <span className="collie-mono-meta truncate">
                                {acc.baseUrl}
                              </span>
                              {acc.hasToken && (
                                <span
                                  className="inline-flex items-center gap-1 text-[11.5px] font-medium"
                                  style={{ color: "var(--collie-success)" }}
                                >
                                  <KeyRound className="w-3 h-3" strokeWidth={1.6} />
                                  已存钥匙串
                                </span>
                              )}
                            </div>
                            {acc.username && (
                              <div className="collie-mono-meta">
                                @{acc.username}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={testingAccountId === acc.id}
                              onClick={() => void handleTestAccount(acc.id)}
                              className="collie-ghost h-8 px-2.5 rounded-lg text-[12.5px] inline-flex items-center gap-1.5"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${
                                  testingAccountId === acc.id ? "animate-spin" : ""
                                }`}
                                strokeWidth={1.6}
                              />
                              测试
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAccount({ ...acc });
                                setAccountTokenInput("");
                              }}
                              className="collie-ghost h-8 px-2.5 rounded-lg text-[12.5px]"
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteAccount(acc.id)}
                              className="collie-ghost h-8 w-8 rounded-lg inline-flex items-center justify-center"
                              style={{ color: "var(--collie-danger)" }}
                              title="删除账号"
                            >
                              <Trash2 className="w-4 h-4" strokeWidth={1.6} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {editingAccount && (
                    <div
                      className="rounded-xl p-4 space-y-3"
                      style={{ background: "var(--collie-glass-subtle)" }}
                    >
                      <div className="text-[14px] font-semibold">配置 GitLab 账号</div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          value={editingAccount.name}
                          onChange={(e) =>
                            setEditingAccount({
                              ...editingAccount,
                              name: e.target.value,
                            })
                          }
                          placeholder="显示名称"
                          className="glass-input h-9 px-3 rounded-lg text-[13.5px]"
                        />
                        <input
                          type="text"
                          value={editingAccount.baseUrl}
                          onChange={(e) =>
                            setEditingAccount({
                              ...editingAccount,
                              baseUrl: e.target.value,
                            })
                          }
                          placeholder="http://10.52.3.188"
                          className="glass-input h-9 px-3 rounded-lg text-[13px] font-mono"
                        />
                      </div>
                      <input
                        type="password"
                        value={accountTokenInput}
                        onChange={(e) => setAccountTokenInput(e.target.value)}
                        placeholder={
                          editingAccount.hasToken
                            ? "PAT 已存钥匙串（留空保持不变）"
                            : "输入 Personal Access Token（需 api 权限）"
                        }
                        className="glass-input w-full h-9 px-3 rounded-lg text-[13px] font-mono"
                      />
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-4 text-[13px]" style={{ color: "var(--collie-text-secondary)" }}>
                          <label className="inline-flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={editingAccount.insecureTls}
                              onChange={(e) =>
                                setEditingAccount({
                                  ...editingAccount,
                                  insecureTls: e.target.checked,
                                })
                              }
                            />
                            忽略自签证书
                          </label>
                          <label className="inline-flex items-center gap-1.5">
                            超时(秒)
                            <input
                              type="number"
                              min={1}
                              max={30}
                              value={editingAccount.timeoutSecs}
                              onChange={(e) =>
                                setEditingAccount({
                                  ...editingAccount,
                                  timeoutSecs: Number(e.target.value) || 3,
                                })
                              }
                              className="glass-input h-8 w-16 px-2 rounded-md text-[13px] font-mono tabular-nums"
                            />
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingAccount(null)}
                            className="glass-pill h-8 px-3 rounded-lg text-[13px]"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSaveAccount()}
                            className="glass-btn-primary h-8 px-3.5 rounded-lg text-[13px] font-medium"
                          >
                            保存账号
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                {/* Remote Project Browser */}
                {draft.accounts.length > 0 && (
                  <section className="space-y-3">
                    <h3 className="text-[15px] font-semibold">添加远端项目</h3>
                    <div className="flex items-center gap-2">
                      <select
                        value={browseAccountId}
                        onChange={(e) => setBrowseAccountId(e.target.value)}
                        className="glass-input h-9 px-3 rounded-lg text-[13px]"
                      >
                        {draft.accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 absolute left-3 top-2.5 opacity-50" strokeWidth={1.6} />
                        <input
                          type="text"
                          value={remoteSearch}
                          onChange={(e) => setRemoteSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              void handleFetchRemoteProjects();
                            }
                          }}
                          placeholder="搜索项目名"
                          className="glass-input w-full h-9 pl-9 pr-3 rounded-lg text-[13px]"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={loadingRemote || !browseAccountId}
                        onClick={() => void handleFetchRemoteProjects()}
                        className="glass-pill h-9 px-3.5 rounded-lg text-[13px] font-medium shrink-0"
                      >
                        {loadingRemote ? "拉取中" : "浏览项目"}
                      </button>
                    </div>

                    {remoteProjects.length > 0 && (
                      <div
                        className="rounded-xl p-2 max-h-44 overflow-y-auto collie-scroll divide-y"
                        style={{
                          background: "var(--collie-glass-subtle)",
                          borderColor: "var(--collie-border)",
                        }}
                      >
                        {remoteProjects.map((rp) => {
                          const alreadyAdded = draft.projects.some(
                            (p) =>
                              p.accountId === browseAccountId &&
                              p.remoteProjectId === rp.id
                          );
                          return (
                            <div
                              key={rp.id}
                              className="flex items-center justify-between gap-2 px-2.5 py-2"
                              style={{ borderColor: "var(--collie-border)" }}
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-[13.5px] truncate">
                                  {rp.name}
                                </div>
                                <div className="collie-mono-meta truncate">
                                  {rp.pathWithNamespace}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={alreadyAdded}
                                onClick={() => handleAddRemoteProject(rp)}
                                className="glass-pill h-7 px-3 rounded-lg text-[12.5px] shrink-0"
                              >
                                {alreadyAdded ? "已添加" : "添加"}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

                {/* Configured Projects */}
                <section className="space-y-3">
                  <div className="flex items-baseline gap-2">
                    <h3 className="text-[15px] font-semibold">已配置项目</h3>
                    <span className="collie-mono-meta">
                      {draft.projects.length}
                    </span>
                  </div>
                  <div className="space-y-3">
                    {draft.projects.map((proj) => (
                      <div
                        key={proj.id}
                        className="rounded-xl p-4 space-y-3"
                        style={{ background: "var(--collie-glass-subtle)" }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={proj.enabled}
                              onChange={(e) =>
                                updateProject(proj.id, {
                                  enabled: e.target.checked,
                                })
                              }
                              className="rounded accent-[var(--collie-accent)]"
                            />
                            <span className="font-semibold text-[14px] truncate">
                              {proj.name}
                            </span>
                            <span className="collie-mono-meta truncate">
                              {proj.pathWithNamespace}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      projects: prev.projects.filter(
                                        (p) => p.id !== proj.id
                                      ),
                                    }
                                  : prev
                              )
                            }
                            className="collie-ghost w-7 h-7 rounded-lg inline-flex items-center justify-center"
                            style={{ color: "var(--collie-danger)" }}
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-3 text-[12.5px]">
                          <label className="space-y-1">
                            <span style={{ color: "var(--collie-text-secondary)" }}>
                              角色
                            </span>
                            <select
                              value={proj.role}
                              onChange={(e) =>
                                updateProject(proj.id, {
                                  role: e.target.value as ProjectConfig["role"],
                                })
                              }
                              className="glass-input w-full h-9 px-2.5 rounded-lg text-[13px]"
                            >
                              <option value="participant">参与者</option>
                              <option value="manager">管理者（含 Milestone 进度）</option>
                            </select>
                          </label>

                          <label className="space-y-1">
                            <span style={{ color: "var(--collie-text-secondary)" }}>
                              MR 审核标签前缀
                            </span>
                            <input
                              type="text"
                              value={proj.reviewLabelPrefix}
                              onChange={(e) =>
                                updateProject(proj.id, {
                                  reviewLabelPrefix: e.target.value,
                                })
                              }
                              className="glass-input w-full h-9 px-2.5 rounded-lg text-[13px] font-mono"
                            />
                          </label>

                          <label className="space-y-1 col-span-2">
                            <span style={{ color: "var(--collie-text-secondary)" }}>
                              审核标签列表（逗号分隔）
                            </span>
                            <ReviewLabelsInput
                              labels={proj.reviewLabels}
                              onCommit={(labels) =>
                                updateProject(proj.id, { reviewLabels: labels })
                              }
                            />
                          </label>

                          <div className="space-y-1.5 col-span-2">
                            <div className="flex items-center justify-between gap-2">
                              <span style={{ color: "var(--collie-text-secondary)" }}>
                                完成起始列（选定标签及之后均算完成）
                              </span>
                              {(proj.doneLabels?.length ?? 0) > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateProject(proj.id, { doneLabels: [] })
                                  }
                                  className="text-[11.5px] hover:underline"
                                  style={{ color: "var(--collie-text-muted)" }}
                                >
                                  恢复默认
                                </button>
                              )}
                            </div>

                            <DoneLabelsEditor
                              doneLabels={proj.doneLabels ?? []}
                              boardLabelColumns={(() => {
                                const snap = snapshots[proj.id];
                                const activeBoard =
                                  snap?.boards.find(
                                    (b) => b.id === snap.activeBoardId
                                  ) ?? snap?.boards[0];
                                if (!activeBoard) return [];
                                return [...activeBoard.lists]
                                  .filter(
                                    (l) =>
                                      l.listType === "label" &&
                                      Boolean(l.labelName)
                                  )
                                  .sort((a, b) => a.position - b.position)
                                  .map((l) => ({
                                    name: l.labelName!,
                                    color: l.color || "#64748b",
                                  }));
                              })()}
                              onChange={(next) =>
                                updateProject(proj.id, { doneLabels: next })
                              }
                            />
                            <p
                              className="text-[11.5px] leading-[1.45]"
                              style={{ color: "var(--collie-text-muted)" }}
                            >
                              点选看板中的某一列后，该列及右侧所有列（含 Closed）均视为已完成；总览将自动隐藏已完成 Issue，Milestone 进度按此统计。
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}

            {/* TAB 2: AI 与周报 */}
            {tab === "ai" && (
              <div className="space-y-6">
                <section className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[15px] font-semibold">
                        周报 AI 引擎
                      </h3>
                      <p
                        className="text-[12.5px] mt-0.5"
                        style={{ color: "var(--collie-text-muted)" }}
                      >
                        {aiProvider === "codex"
                          ? "直接调用本机 codex exec，复用 ~/.codex 配置与模型，无需重复填写 API Key"
                          : "接入 OpenAI 兼容接口润色周报；留空时仍可生成本地结构化周报"}
                      </p>
                    </div>

                    <div
                      className="flex items-center p-0.5 rounded-lg shrink-0"
                      style={{ background: "var(--collie-glass-subtle)" }}
                    >
                      {(
                        [
                          { id: "codex", label: "Codex CLI" },
                          { id: "openai", label: "OpenAI 接口" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleSwitchAiProvider(opt.id)}
                          className="h-8 px-3 rounded-md text-[12.5px] font-medium transition-colors"
                          style={{
                            background:
                              aiProvider === opt.id
                                ? "var(--collie-glass-strong)"
                                : "transparent",
                            color:
                              aiProvider === opt.id
                                ? "var(--collie-text-primary)"
                                : "var(--collie-text-secondary)",
                            boxShadow:
                              aiProvider === opt.id
                                ? "var(--collie-shadow-sm)"
                                : "none",
                          }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-3 text-[12.5px]">
                    {aiProvider === "openai" && (
                      <>
                        <label className="block space-y-1">
                          <span style={{ color: "var(--collie-text-secondary)" }}>
                            Base URL
                          </span>
                          <input
                            type="text"
                            value={draft.ai.genericBaseUrl}
                            onChange={(e) => {
                              setAiStatus(null);
                              setDraft({
                                ...draft,
                                ai: {
                                  ...draft.ai,
                                  genericBaseUrl: e.target.value,
                                },
                              });
                            }}
                            placeholder="https://api.openai.com/v1"
                            className="glass-input w-full h-9 px-3 rounded-lg font-mono text-[13px]"
                          />
                        </label>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span style={{ color: "var(--collie-text-secondary)" }}>
                              API Key
                            </span>
                            {draft.ai.genericHasApiKey && (
                              <span
                                className="inline-flex items-center gap-1 text-[11.5px] font-medium"
                                style={{ color: "var(--collie-success)" }}
                              >
                                <CheckCircle2
                                  className="w-3.5 h-3.5"
                                  strokeWidth={1.6}
                                />
                                已存钥匙串
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="password"
                              value={genericApiKeyInput}
                              onChange={(e) => {
                                setAiStatus(null);
                                setGenericApiKeyInput(e.target.value);
                              }}
                              placeholder={
                                draft.ai.genericHasApiKey
                                  ? "输入新的 API Key 覆盖钥匙串记录（留空使用已存 Key）"
                                  : "输入 API Key"
                              }
                              className="glass-input flex-1 h-9 px-3 rounded-lg font-mono text-[13px]"
                            />
                            <button
                              type="button"
                              disabled={!genericApiKeyInput.trim() || savingApiKey}
                              onClick={() => void handleSaveGenericApiKey()}
                              className="glass-pill h-9 px-3.5 rounded-lg text-[13px] font-medium shrink-0"
                            >
                              {savingApiKey ? "保存中" : "存入钥匙串"}
                            </button>
                          </div>
                        </div>
                      </>
                    )}

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: "var(--collie-text-secondary)" }}>
                          {aiProvider === "codex"
                            ? "Codex 模型（从本机配置拉取后选择）"
                            : "模型（从接口拉取后选择）"}
                        </span>
                        {fetchedModels.length > 0 && (
                          <span className="collie-mono-meta">
                            可选 {fetchedModels.length} 个
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="relative flex-1 min-w-0" ref={modelPickerRef}>
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                fetchedModels.length === 0 &&
                                (aiProvider === "codex" ||
                                  draft.ai.genericBaseUrl.trim()) &&
                                !fetchingModels
                              ) {
                                void handleFetchModelsForProvider(aiProvider);
                                return;
                              }
                              setModelPickerOpen((v) => !v);
                            }}
                            className="collie-ghost w-full h-9 px-3 rounded-lg border flex items-center justify-between gap-2 text-left text-[13px]"
                            style={{
                              borderColor: "var(--collie-border-strong)",
                              background: "var(--collie-input-bg)",
                              color: selectedModel
                                ? "var(--collie-text-primary)"
                                : "var(--collie-text-muted)",
                            }}
                            aria-label="选择 AI 模型"
                          >
                            <span className="truncate font-mono">
                              {selectedModel ||
                                (fetchedModels.length > 0
                                  ? "请选择模型"
                                  : "请先点击右侧「拉取模型」")}
                            </span>
                            <ChevronDown
                              className="w-4 h-4 shrink-0"
                              strokeWidth={1.6}
                              style={{ color: "var(--collie-text-muted)" }}
                            />
                          </button>

                          {modelPickerOpen && (
                            <div
                              data-collie-menu-open="true"
                              className="glass-popover absolute left-0 right-0 top-11 rounded-xl overflow-hidden z-50 flex flex-col"
                            >
                              <div
                                className="px-2.5 h-9 flex items-center gap-2 border-b shrink-0"
                                style={{ borderColor: "var(--collie-border)" }}
                              >
                                <Search
                                  className="w-3.5 h-3.5 shrink-0"
                                  strokeWidth={1.6}
                                  style={{ color: "var(--collie-text-muted)" }}
                                />
                                <input
                                  ref={modelSearchRef}
                                  type="text"
                                  value={modelQuery}
                                  onChange={(e) => setModelQuery(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                      e.stopPropagation();
                                      setModelPickerOpen(false);
                                    }
                                  }}
                                  placeholder="搜索模型名称"
                                  className="flex-1 bg-transparent text-[12.5px] font-mono focus:outline-none"
                                  style={{ color: "var(--collie-text-primary)" }}
                                />
                                {modelQuery && (
                                  <button
                                    type="button"
                                    onClick={() => setModelQuery("")}
                                    className="collie-ghost w-5 h-5 rounded flex items-center justify-center"
                                    aria-label="清空"
                                  >
                                    <X className="w-3 h-3" strokeWidth={1.6} />
                                  </button>
                                )}
                              </div>

                              <div className="max-h-56 overflow-y-auto collie-scroll p-1.5 space-y-0.5">
                                {fetchedModels.length === 0 ? (
                                  <div
                                    className="py-5 px-3 text-center text-[12.5px]"
                                    style={{ color: "var(--collie-text-muted)" }}
                                  >
                                    {aiProvider === "codex"
                                      ? "暂无模型列表，请点击「拉取模型」读取本机 Codex 模型"
                                      : "暂无模型列表，请先填写 Base URL 并点击「拉取模型」"}
                                  </div>
                                ) : filteredModels.length === 0 ? (
                                  <div
                                    className="py-5 px-3 text-center text-[12.5px]"
                                    style={{ color: "var(--collie-text-muted)" }}
                                  >
                                    未找到匹配的模型
                                  </div>
                                ) : (
                                  filteredModels.map((modelId) => {
                                    const isSelected = selectedModel === modelId;
                                    return (
                                      <button
                                        key={modelId}
                                        type="button"
                                        onClick={() => {
                                          setDraft((prev) =>
                                            prev
                                              ? {
                                                  ...prev,
                                                  ai:
                                                    aiProvider === "codex"
                                                      ? {
                                                          ...prev.ai,
                                                          codexModel: modelId,
                                                        }
                                                      : {
                                                          ...prev.ai,
                                                          genericModel: modelId,
                                                        },
                                                }
                                              : prev
                                          );
                                          setModelPickerOpen(false);
                                        }}
                                        className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-[13px] font-mono transition-colors hover:bg-[var(--collie-glass-subtle)]"
                                        style={{
                                          background: isSelected
                                            ? "var(--collie-accent-soft)"
                                            : "transparent",
                                          color: isSelected
                                            ? "var(--collie-accent-text)"
                                            : "var(--collie-text-primary)",
                                        }}
                                      >
                                        <span className="truncate font-medium">
                                          {modelId}
                                        </span>
                                        {isSelected && (
                                          <Check
                                            className="w-4 h-4 shrink-0"
                                            strokeWidth={1.6}
                                            style={{ color: "var(--collie-accent)" }}
                                          />
                                        )}
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={
                            (aiProvider === "openai" &&
                              !draft.ai.genericBaseUrl.trim()) ||
                            fetchingModels
                          }
                          onClick={() =>
                            void handleFetchModelsForProvider(aiProvider)
                          }
                          className="glass-pill h-9 px-3.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0"
                        >
                          {fetchingModels ? (
                            <Loader2
                              className="w-3.5 h-3.5 animate-spin"
                              strokeWidth={1.6}
                            />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.6} />
                          )}
                          拉取模型
                        </button>

                        <button
                          type="button"
                          disabled={
                            (aiProvider === "openai" &&
                              !draft.ai.genericBaseUrl.trim()) ||
                            testingAi
                          }
                          onClick={() => void handleTestAiConnection()}
                          className="glass-pill h-9 px-3.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0"
                        >
                          {testingAi ? (
                            <Loader2
                              className="w-3.5 h-3.5 animate-spin"
                              strokeWidth={1.6}
                            />
                          ) : (
                            <PlugZap className="w-3.5 h-3.5" strokeWidth={1.6} />
                          )}
                          测试连接
                        </button>
                      </div>
                    </div>

                    {aiStatus && (
                      <div
                        className="rounded-xl px-3.5 py-2.5 flex items-start gap-2 text-[12.5px] leading-[1.5]"
                        style={{
                          background: aiStatus.ok
                            ? "var(--collie-success-soft)"
                            : "var(--collie-danger-soft)",
                          color: aiStatus.ok
                            ? "var(--collie-success)"
                            : "var(--collie-danger)",
                        }}
                      >
                        {aiStatus.ok ? (
                          <CheckCircle2
                            className="w-4 h-4 shrink-0 mt-0.5"
                            strokeWidth={1.6}
                          />
                        ) : (
                          <AlertCircle
                            className="w-4 h-4 shrink-0 mt-0.5"
                            strokeWidth={1.6}
                          />
                        )}
                        <span className="break-all">{aiStatus.message}</span>
                      </div>
                    )}
                  </div>
                </section>

                <section
                  className="pt-5 border-t space-y-3.5"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-[15px] font-semibold">周报策略与模板</h3>
                    <button
                      type="button"
                      onClick={addTemplate}
                      className="collie-ghost h-8 px-3 rounded-lg inline-flex items-center gap-1.5 text-[13px] font-medium"
                      style={{ color: "var(--collie-accent-text)" }}
                    >
                      <Plus className="w-4 h-4" strokeWidth={1.6} />
                      新增模板
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-[12.5px]">
                    <label className="space-y-1">
                      <span style={{ color: "var(--collie-text-secondary)" }}>
                        默认范围
                      </span>
                      <select
                        value={draft.weeklyReport.defaultMode}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            weeklyReport: {
                              ...draft.weeklyReport,
                              defaultMode: e.target.value as
                                | "lookback_days"
                                | "this_week",
                            },
                          })
                        }
                        className="glass-input w-full h-9 px-2.5 rounded-lg text-[13px]"
                      >
                        <option value="lookback_days">按天数倒推</option>
                        <option value="this_week">本周一至今</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span style={{ color: "var(--collie-text-secondary)" }}>
                        倒推天数
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={draft.weeklyReport.lookbackDays}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            weeklyReport: {
                              ...draft.weeklyReport,
                              lookbackDays: Number(e.target.value) || 7,
                            },
                          })
                        }
                        className="glass-input w-full h-9 px-3 rounded-lg text-[13px] font-mono tabular-nums"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {draft.weeklyReport.templates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => setSelectedTemplateId(tpl.id)}
                        className="h-8 px-3 rounded-lg text-[13px] font-medium transition-colors"
                        style={{
                          background:
                            activeTemplate?.id === tpl.id
                              ? "var(--collie-accent-soft)"
                              : "var(--collie-glass-subtle)",
                          color:
                            activeTemplate?.id === tpl.id
                              ? "var(--collie-accent-text)"
                              : "var(--collie-text-secondary)",
                        }}
                      >
                        {tpl.name}
                      </button>
                    ))}
                  </div>

                  {activeTemplate && (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2.5">
                        <input
                          type="text"
                          value={activeTemplate.name}
                          onChange={(e) =>
                            updateTemplate(activeTemplate.id, {
                              name: e.target.value,
                            })
                          }
                          className="glass-input flex-1 h-9 px-3 rounded-lg text-[13.5px]"
                        />
                        {draft.weeklyReport.templates.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      weeklyReport: {
                                        ...prev.weeklyReport,
                                        templates:
                                          prev.weeklyReport.templates.filter(
                                            (t) => t.id !== activeTemplate.id
                                          ),
                                      },
                                    }
                                  : prev
                              )
                            }
                            className="collie-ghost h-9 w-9 rounded-lg inline-flex items-center justify-center"
                            style={{ color: "var(--collie-danger)" }}
                          >
                            <Trash2 className="w-4 h-4" strokeWidth={1.6} />
                          </button>
                        )}
                      </div>
                      <textarea
                        value={activeTemplate.content}
                        onChange={(e) =>
                          updateTemplate(activeTemplate.id, {
                            content: e.target.value,
                          })
                        }
                        rows={5}
                        className="glass-input w-full rounded-xl p-3 font-mono text-[13px] leading-[1.6] resize-none"
                      />
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* TAB 3: 通用 */}
            {tab === "general" && (
              <section
                className="divide-y"
                style={{ borderColor: "var(--collie-border)" }}
              >
                <div
                  className="pb-5 flex items-center justify-between gap-4"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div>
                    <div className="font-medium text-[14px]">全局快捷键</div>
                    <div
                      className="text-[12.5px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      默认 Alt+Shift+K，保存后生效
                    </div>
                  </div>
                  <input
                    type="text"
                    value={draft.shortcut}
                    onChange={(e) =>
                      setDraft({ ...draft, shortcut: e.target.value })
                    }
                    className="glass-input w-44 h-9 px-3 rounded-lg font-mono text-[13px] text-center"
                  />
                </div>

                <div
                  className="py-5 flex items-center justify-between gap-4"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div>
                    <div className="font-medium text-[14px]">外观主题</div>
                    <div
                      className="text-[12.5px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      纯白浅色与深色炭灰自适应切换
                    </div>
                  </div>
                  <div
                    className="flex items-center p-0.5 rounded-lg"
                    style={{ background: "var(--collie-glass-subtle)" }}
                  >
                    {(
                      [
                        { id: "system", label: "跟随系统" },
                        { id: "light", label: "浅色" },
                        { id: "dark", label: "深色" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraft({ ...draft, theme: opt.id })}
                        className="h-8 px-3 rounded-md text-[13px] font-medium transition-colors"
                        style={{
                          background:
                            draft.theme === opt.id
                              ? "var(--collie-glass-strong)"
                              : "transparent",
                          color:
                            draft.theme === opt.id
                              ? "var(--collie-text-primary)"
                              : "var(--collie-text-secondary)",
                          boxShadow:
                            draft.theme === opt.id
                              ? "var(--collie-shadow-sm)"
                              : "none",
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  className="pt-5 flex items-center justify-between gap-4"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div>
                    <div className="font-medium text-[14px]">演示模式</div>
                    <div
                      className="text-[12.5px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      使用内置仿真数据体验全部交互
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-[13.5px]">
                    <input
                      type="checkbox"
                      checked={draft.demoMode}
                      onChange={(e) =>
                        void handleToggleDemoMode(e.target.checked)
                      }
                      className="w-4 h-4 rounded accent-[var(--collie-accent)]"
                    />
                    <span>{draft.demoMode ? "已开启" : "已关闭"}</span>
                  </label>
                </div>
              </section>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="px-6 py-4 border-t flex items-center justify-end gap-2.5"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <button
            type="button"
            onClick={() => setShowSettings(false)}
            className="glass-pill h-9 px-4 rounded-xl text-[13.5px] font-medium"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveAll()}
            className="glass-btn-primary h-9 px-5 rounded-xl text-[13.5px] font-medium"
          >
            {saving ? "保存中" : "保存设置"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReviewLabelsInput({
  labels,
  onCommit,
}: {
  labels: string[];
  onCommit: (next: string[]) => void;
}) {
  const [text, setText] = useState(() => labels.join(", "));

  return (
    <input
      type="text"
      value={text}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        onCommit(
          raw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        );
      }}
      placeholder="review::pending, review::approved"
      className="glass-input w-full h-9 px-2.5 rounded-lg text-[13px] font-mono"
    />
  );
}

function DoneLabelsEditor({
  doneLabels,
  boardLabelColumns,
  onChange,
}: {
  doneLabels: string[];
  boardLabelColumns: Array<{ name: string; color: string }>;
  onChange: (next: string[]) => void;
}) {
  const [text, setText] = useState(() => doneLabels[0] ?? "");

  useEffect(() => {
    setText(doneLabels[0] ?? "");
  }, [doneLabels.join(",")]);

  const thresholdIdx =
    doneLabels.length > 0
      ? boardLabelColumns.findIndex((col) =>
          doneLabels.some(
            (l) => l.trim().toLowerCase() === col.name.trim().toLowerCase()
          )
        )
      : -1;

  const selectThreshold = (colName: string) => {
    const isCurrentStart =
      doneLabels.length === 1 &&
      doneLabels[0].trim().toLowerCase() === colName.trim().toLowerCase();
    onChange(isCurrentStart ? [] : [colName]);
  };

  return (
    <div className="space-y-2">
      {boardLabelColumns.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {boardLabelColumns.map((col, idx) => {
            const isStart = thresholdIdx === idx;
            const isIncluded = thresholdIdx >= 0 && idx >= thresholdIdx;
            return (
              <div key={col.name} className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => selectThreshold(col.name)}
                  className="h-7 px-2.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors border"
                  style={{
                    background: isStart
                      ? "var(--collie-accent-soft)"
                      : isIncluded
                        ? "var(--collie-success-soft)"
                        : "var(--collie-glass-strong)",
                    borderColor: isStart
                      ? "var(--collie-accent)"
                      : isIncluded
                        ? "var(--collie-success)"
                        : "var(--collie-border-strong)",
                    color: isStart
                      ? "var(--collie-accent-text)"
                      : isIncluded
                        ? "var(--collie-success)"
                        : "var(--collie-text-secondary)",
                  }}
                  title={
                    isStart
                      ? "当前完成起始列（再点恢复默认）"
                      : isIncluded
                        ? "位于完成起始列之后，已自动计入完成"
                        : `点击设为完成起始列（从「${col.name}」及之后算完成）`
                  }
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: col.color }}
                  />
                  <span>{col.name}</span>
                  {isIncluded && <span className="text-[11px]">✓</span>}
                </button>
                {idx < boardLabelColumns.length - 1 && (
                  <span
                    className="text-[11px] select-none"
                    style={{ color: "var(--collie-text-muted)" }}
                  >
                    →
                  </span>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <input
          type="text"
          value={text}
          onChange={(e) => {
            const val = e.target.value;
            setText(val);
            const clean = val.trim();
            onChange(clean ? [clean] : []);
          }}
          placeholder="留空用默认，或填写完成起始列标签（如 Done、dev-ready）"
          className="glass-input w-full h-9 px-2.5 rounded-lg text-[12.5px] font-mono"
        />
      )}
    </div>
  );
}
