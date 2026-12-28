import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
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
  LabelInfo,
  MrReviewStageLabels,
  ProjectConfig,
  RemoteProjectOption,
  SourceAccount,
  WeeklyTemplate,
} from "../types/collie";
import {
  DEFAULT_MR_REVIEW_STAGE_LABELS,
  getAllStageConfiguredLabels,
  MR_REVIEW_BOARD_COLUMNS,
} from "../utils/boardHelpers";
import { SlidingSegmented, SlidingSwitch } from "./SlidingTabs";

type SettingsTab = "accounts" | "ai" | "general";

const NAV_ITEMS: ReadonlyArray<{
  id: SettingsTab;
  label: string;
  icon: typeof FolderGit2;
}> = [
  { id: "accounts", label: "账号与项目", icon: FolderGit2 },
  { id: "ai", label: "AI 与周报", icon: Cpu },
  { id: "general", label: "通用", icon: Sliders },
];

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
  const [browseAccountMenuOpen, setBrowseAccountMenuOpen] = useState(false);
  const browseAccountMenuRef = useRef<HTMLDivElement>(null);
  const [remoteSearch, setRemoteSearch] = useState("");
  const [remoteProjects, setRemoteProjects] = useState<RemoteProjectOption[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [expandedReviewProjects, setExpandedReviewProjects] = useState<
    Record<string, boolean>
  >({});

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

  // Sliding vertical pill for left navigation rail
  const navRefs = useRef<Map<SettingsTab, HTMLButtonElement>>(new Map());
  const navMeasuredRef = useRef(false);
  const [navThumb, setNavThumb] = useState<{
    top: number;
    height: number;
    ready: boolean;
    animated: boolean;
  }>({ top: 0, height: 0, ready: false, animated: false });

  const measureNav = useCallback(
    (animate: boolean) => {
      const el = navRefs.current.get(tab);
      if (!el || el.offsetHeight <= 0) return;
      setNavThumb({
        top: el.offsetTop,
        height: el.offsetHeight,
        ready: true,
        animated: animate && navMeasuredRef.current,
      });
      navMeasuredRef.current = true;
    },
    [tab]
  );

  useLayoutEffect(() => {
    if (!showSettings) {
      navMeasuredRef.current = false;
      return;
    }
    measureNav(true);
  }, [showSettings, measureNav]);

  useEffect(() => {
    if (showSettings && settings && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setTab(settingsTab);
      setDraft(structuredClone(settings));
      setEditingAccount(null);
      setAccountTokenInput("");
      setBrowseAccountId(settings.accounts[0]?.id ?? "");
      setBrowseAccountMenuOpen(false);
      setRemoteProjects([]);
      setExpandedReviewProjects({});
      setGenericApiKeyInput("");
      setAiStatus(null);
      setModelPickerOpen(false);
      setModelQuery("");
      setSelectedTemplateId(settings.weeklyReport.templates[0]?.id ?? "");
    } else if (!showSettings) {
      wasOpenRef.current = false;
      setBrowseAccountMenuOpen(false);
      setModelPickerOpen(false);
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

  useEffect(() => {
    if (!browseAccountMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (
        browseAccountMenuRef.current &&
        !browseAccountMenuRef.current.contains(e.target as Node)
      ) {
        setBrowseAccountMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setBrowseAccountMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [browseAccountMenuOpen]);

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

  const selectedBrowseAccount =
    draft.accounts.find((a) => a.id === browseAccountId) ??
    draft.accounts[0] ??
    null;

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
      showToast("账号已保存，Token 已本地安全存储", "success");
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
    const targetAccId = selectedBrowseAccount?.id;
    if (!targetAccId) return;
    setLoadingRemote(true);
    try {
      const list = await api.listRemoteProjects(targetAccId, remoteSearch);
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
    const targetAccId = selectedBrowseAccount?.id;
    if (!targetAccId) return;
    const exists = draft.projects.some(
      (p) => p.accountId === targetAccId && p.remoteProjectId === remote.id
    );
    if (exists) {
      showToast("该项目已在配置列表中", "info");
      return;
    }
    const newProj: ProjectConfig = {
      id: `proj-${targetAccId}-${remote.id}`,
      accountId: targetAccId,
      remoteProjectId: remote.id,
      name: remote.name,
      pathWithNamespace: remote.pathWithNamespace,
      webUrl: remote.webUrl,
      role: "participant",
      defaultBoardId: null,
      reviewLabelPrefix: "ai-review",
      reviewLabels: [
        "ai-review::needed",
        "ai-review-running",
        "ai-review-retrying",
        "ai-review-paused",
        "ai-review::changes-requested",
        "ai-review::needs-human",
        "ai-review::ready-for-human",
      ],
      reviewBotHealthUrl: "",
      doneLabels: [],
      enabled: true,
    };
    setDraft((prev) =>
      prev ? { ...prev, projects: [...prev.projects, newProj] } : prev
    );
    showToast(`已添加项目「${remote.name}」，记得保存设置`, "success");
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
      showToast("API Key 已安全保存", "success");
    } catch (err) {
      showToast(
        `保存 API Key 失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setSavingApiKey(false);
    }
  };

  const applyFetchedModels = (
    models: string[],
    targetProvider: "openai" | "codex"
  ) => {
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
      content: "## 本周完成\n\n## 进行中\n- \n\n## 下周计划\n- ",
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

  const isDirty =
    Boolean(genericApiKeyInput.trim()) ||
    JSON.stringify(draft) !== JSON.stringify(settings);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-5"
      style={{ background: "var(--collie-backdrop)" }}
      onClick={() => setShowSettings(false)}
    >
      <div
        className="glass-popover collie-modal-enter w-full max-w-[920px] h-[84vh] rounded-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-6 h-14 border-b flex items-center justify-between shrink-0"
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

        {/* Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Navigation Rail with smooth vertical sliding thumb */}
          <nav
            className="w-48 p-3 border-r shrink-0"
            style={{
              borderColor: "var(--collie-border)",
              background: "var(--collie-glass-subtle)",
            }}
          >
            <div className="relative space-y-1">
              {navThumb.ready && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-0 right-0 rounded-xl border"
                  style={{
                    height: `${navThumb.height}px`,
                    transform: `translate3d(0, ${navThumb.top}px, 0)`,
                    background: "var(--collie-glass-strong)",
                    borderColor: "var(--collie-border)",
                    boxShadow: "var(--collie-shadow-sm)",
                    transition: navThumb.animated
                      ? "transform 240ms cubic-bezier(0.22, 1, 0.36, 1), height 240ms cubic-bezier(0.22, 1, 0.36, 1)"
                      : "none",
                    willChange: "transform, height",
                  }}
                />
              )}

              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                const metaBadge =
                  item.id === "accounts"
                    ? String(draft.projects.filter((p) => p.enabled).length)
                    : item.id === "ai"
                      ? aiProvider === "codex"
                        ? "Codex"
                        : draft.ai.genericBaseUrl.trim()
                          ? "API"
                          : null
                      : null;

                return (
                  <button
                    key={item.id}
                    ref={(node) => {
                      if (node) navRefs.current.set(item.id, node);
                      else navRefs.current.delete(item.id);
                    }}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className="relative z-10 w-full h-10 px-3 rounded-xl flex items-center justify-between gap-2 text-[13.5px] font-medium transition-colors duration-150"
                    style={{
                      color: active
                        ? "var(--collie-text-primary)"
                        : "var(--collie-text-secondary)",
                    }}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Icon
                        className="w-4 h-4 shrink-0"
                        strokeWidth={1.6}
                        style={{
                          color: active
                            ? "var(--collie-accent)"
                            : "var(--collie-text-muted)",
                        }}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {metaBadge && (
                      <span
                        className="collie-mono-meta shrink-0"
                        style={{
                          color: active
                            ? "var(--collie-accent-text)"
                            : "var(--collie-text-muted)",
                        }}
                      >
                        {metaBadge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Right Content Pane */}
          <div className="flex-1 min-h-0 overflow-y-auto collie-scroll px-6 py-5 pb-12 space-y-5">
            {/* TAB 1: 账号与项目 */}
            {tab === "accounts" && (
              <>
                {draft.demoMode && (
                  <div
                    className="rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-[13px]"
                    style={{
                      background: "var(--collie-accent-soft)",
                      color: "var(--collie-accent-text)",
                    }}
                  >
                    <div>
                      <div className="font-semibold">当前处于演示模式</div>
                      <div className="text-[12px] opacity-85 mt-0.5">
                        下方显示的是内置演示数据，退出演示模式或添加真实账号后即可恢复真实配置。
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

                {/* Card 1: GitLab Accounts */}
                <section
                  className="rounded-xl border p-4 space-y-3"
                  style={{
                    borderColor: "var(--collie-border)",
                    background: "var(--collie-glass-strong)",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-[14.5px] font-semibold">GitLab 账号</h3>
                    <button
                      type="button"
                      onClick={handleStartNewAccount}
                      className="collie-ghost h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-[12.5px] font-medium"
                      style={{ color: "var(--collie-accent-text)" }}
                    >
                      <Plus className="w-3.5 h-3.5" strokeWidth={1.8} />
                      添加账号
                    </button>
                  </div>

                  {draft.accounts.length > 0 && (
                    <div
                      className="divide-y border-t"
                      style={{ borderColor: "var(--collie-border)" }}
                    >
                      {draft.accounts.map((acc) => (
                        <div
                          key={acc.id}
                          className="py-3 first:pt-3 last:pb-0 flex items-center justify-between gap-3"
                          style={{ borderColor: "var(--collie-border)" }}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-[13.5px]">
                                {acc.name}
                              </span>
                              <span className="collie-mono-meta truncate">
                                {acc.baseUrl}
                              </span>
                              {acc.hasToken && (
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium"
                                  style={{
                                    background: "var(--collie-success-soft)",
                                    color: "var(--collie-success)",
                                  }}
                                >
                                  <KeyRound className="w-3 h-3" strokeWidth={1.6} />
                                  已安全保存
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
                      <div className="text-[13.5px] font-semibold">
                        配置 GitLab 账号
                      </div>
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
                          className="glass-input h-9 px-3 rounded-lg text-[13px]"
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
                            ? "PAT 已保存（留空保持不变）"
                            : "输入 Personal Access Token（需 api 权限）"
                        }
                        className="glass-input w-full h-9 px-3 rounded-lg text-[13px] font-mono"
                      />
                      <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                        <div
                          className="flex items-center gap-4 text-[12.5px]"
                          style={{ color: "var(--collie-text-secondary)" }}
                        >
                          <div className="inline-flex items-center gap-2">
                            <SlidingSwitch
                              checked={editingAccount.insecureTls}
                              onChange={(v) =>
                                setEditingAccount({
                                  ...editingAccount,
                                  insecureTls: v,
                                })
                              }
                              ariaLabel="忽略自签证书"
                            />
                            <span>忽略自签证书</span>
                          </div>
                          <label className="inline-flex items-center gap-1.5">
                            <span>超时(秒)</span>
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
                              className="glass-input h-8 w-16 px-2 rounded-lg text-[12.5px] font-mono tabular-nums text-center"
                            />
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingAccount(null)}
                            className="glass-pill h-8 px-3 rounded-lg text-[12.5px]"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSaveAccount()}
                            className="glass-btn-primary h-8 px-3.5 rounded-lg text-[12.5px] font-medium"
                          >
                            保存账号
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                {/* Card 2: Remote Project Browser */}
                {draft.accounts.length > 0 && (
                  <section
                    className="rounded-xl border p-4 space-y-3"
                    style={{
                      borderColor: "var(--collie-border)",
                      background: "var(--collie-glass-strong)",
                    }}
                  >
                    <h3 className="text-[14.5px] font-semibold">添加远端项目</h3>
                    <div className="flex items-center gap-2">
                      {/* Unified glass-popover account selector */}
                      <div
                        className="relative shrink-0"
                        ref={browseAccountMenuRef}
                      >
                        <button
                          type="button"
                          onClick={() => setBrowseAccountMenuOpen((v) => !v)}
                          className="collie-ghost h-9 px-3 rounded-lg border inline-flex items-center gap-2 text-[13px] font-medium max-w-[180px]"
                          style={{
                            borderColor: "var(--collie-border-strong)",
                            background: "var(--collie-input-bg)",
                            color: "var(--collie-text-primary)",
                          }}
                        >
                          <span className="truncate">
                            {selectedBrowseAccount?.name ?? "选择账号"}
                          </span>
                          <ChevronDown
                            className="w-3.5 h-3.5 shrink-0"
                            strokeWidth={1.6}
                            style={{ color: "var(--collie-text-muted)" }}
                          />
                        </button>

                        {browseAccountMenuOpen && (
                          <div
                            data-collie-menu-open="true"
                            className="glass-popover absolute left-0 top-11 w-56 rounded-xl p-1.5 z-50 space-y-0.5"
                          >
                            {draft.accounts.map((acc) => {
                              const isSelected =
                                acc.id === selectedBrowseAccount?.id;
                              return (
                                <button
                                  key={acc.id}
                                  type="button"
                                  onClick={() => {
                                    setBrowseAccountId(acc.id);
                                    setBrowseAccountMenuOpen(false);
                                  }}
                                  className="w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-[13px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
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
                                    {acc.name}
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
                            })}
                          </div>
                        )}
                      </div>

                      <div className="relative flex-1">
                        <Search
                          className="w-4 h-4 absolute left-3 top-2.5 opacity-45"
                          strokeWidth={1.6}
                        />
                        <input
                          type="text"
                          value={remoteSearch}
                          onChange={(e) => setRemoteSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              void handleFetchRemoteProjects();
                            }
                          }}
                          placeholder="搜索远端项目名"
                          className="glass-input w-full h-9 pl-9 pr-3 rounded-lg text-[13px]"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={loadingRemote || !selectedBrowseAccount}
                        onClick={() => void handleFetchRemoteProjects()}
                        className="glass-pill h-9 px-3.5 rounded-lg text-[13px] font-medium shrink-0 inline-flex items-center gap-1.5"
                      >
                        {loadingRemote && (
                          <Loader2
                            className="w-3.5 h-3.5 animate-spin"
                            strokeWidth={1.6}
                          />
                        )}
                        {loadingRemote ? "拉取中" : "浏览项目"}
                      </button>
                    </div>

                    {remoteProjects.length > 0 && (
                      <div
                        className="rounded-xl p-1.5 max-h-44 overflow-y-auto collie-scroll divide-y"
                        style={{
                          background: "var(--collie-glass-subtle)",
                          borderColor: "var(--collie-border)",
                        }}
                      >
                        {remoteProjects.map((rp) => {
                          const alreadyAdded = draft.projects.some(
                            (p) =>
                              p.accountId === selectedBrowseAccount?.id &&
                              p.remoteProjectId === rp.id
                          );
                          return (
                            <div
                              key={rp.id}
                              className="flex items-center justify-between gap-2 px-2.5 py-2"
                              style={{ borderColor: "var(--collie-border)" }}
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-[13px] truncate">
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
                                className="glass-pill h-7 px-3 rounded-lg text-[12px] shrink-0"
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

                {/* Card 3: Configured Projects */}
                <section className="space-y-3">
                  <div className="flex items-baseline gap-2 px-0.5">
                    <h3 className="text-[14.5px] font-semibold">已配置项目</h3>
                    <span className="collie-mono-meta">
                      {draft.projects.length}
                    </span>
                  </div>

                  <div className="space-y-3">
                    {draft.projects.map((proj) => {
                      const showAdvanced = Boolean(
                        expandedReviewProjects[proj.id]
                      );
                      const boardLabelColumns = (() => {
                        const snap = snapshots[proj.id];
                        const activeBoard =
                          snap?.boards.find(
                            (b) => b.id === snap.activeBoardId
                          ) ?? snap?.boards[0];
                        if (!activeBoard) return [];
                        return [...activeBoard.lists]
                          .filter(
                            (l) =>
                              l.listType === "label" && Boolean(l.labelName)
                          )
                          .sort((a, b) => a.position - b.position)
                          .map((l) => ({
                            name: l.labelName!,
                            color: l.color || "#64748b",
                          }));
                      })();

                      return (
                        <div
                          key={proj.id}
                          className="rounded-xl border p-4 space-y-3.5 transition-opacity"
                          style={{
                            borderColor: "var(--collie-border)",
                            background: "var(--collie-glass-strong)",
                            opacity: proj.enabled ? 1 : 0.65,
                          }}
                        >
                          {/* Top row: switch + name + role sliding toggle + delete */}
                          <div className="flex items-center justify-between gap-3 flex-wrap">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <SlidingSwitch
                                checked={proj.enabled}
                                onChange={(enabled) =>
                                  updateProject(proj.id, { enabled })
                                }
                                ariaLabel={`启用 ${proj.name}`}
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-[14px] truncate">
                                  {proj.name}
                                </div>
                                <div className="collie-mono-meta truncate">
                                  {proj.pathWithNamespace}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <SlidingSegmented
                                value={proj.role}
                                onChange={(role) =>
                                  updateProject(proj.id, { role })
                                }
                                size="xs"
                                options={[
                                  { value: "participant", label: "参与者" },
                                  { value: "manager", label: "管理者" },
                                ]}
                              />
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
                                title="移除项目"
                              >
                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                              </button>
                            </div>
                          </div>

                          {/* Done threshold pipeline */}
                          <div
                            className="rounded-xl p-3 space-y-2"
                            style={{ background: "var(--collie-glass-subtle)" }}
                          >
                            <div className="flex items-center justify-between gap-2 text-[12px]">
                              <span
                                className="font-medium"
                                style={{ color: "var(--collie-text-secondary)" }}
                              >
                                完成起始列（选定列及右侧均算完成）
                              </span>
                              {(proj.doneLabels?.length ?? 0) > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateProject(proj.id, { doneLabels: [] })
                                  }
                                  className="hover:underline"
                                  style={{ color: "var(--collie-text-muted)" }}
                                >
                                  恢复默认
                                </button>
                              )}
                            </div>

                            <DoneLabelsEditor
                              doneLabels={proj.doneLabels ?? []}
                              boardLabelColumns={boardLabelColumns}
                              onChange={(next) =>
                                updateProject(proj.id, { doneLabels: next })
                              }
                            />
                          </div>

                          {/* Collapsible Advanced: MR Review Labels */}
                          <div>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedReviewProjects((prev) => ({
                                  ...prev,
                                  [proj.id]: !prev[proj.id],
                                }))
                              }
                              className="inline-flex items-center gap-1 text-[12px] font-medium transition-colors"
                              style={{ color: "var(--collie-text-muted)" }}
                            >
                              {showAdvanced ? (
                                <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.6} />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.6} />
                              )}
                              <span>MR 审核状态与标签配置</span>
                            </button>

                            {showAdvanced && (
                              <div className="mt-2.5 space-y-3 text-[12px]">
                                <ReviewStageLabelsEditor
                                  stageLabels={proj.reviewStageLabels ?? null}
                                  projectLabels={snapshots[proj.id]?.labels ?? []}
                                  onChange={(nextStages) => {
                                    const stageAll =
                                      getAllStageConfiguredLabels(nextStages);
                                    const patch: Partial<ProjectConfig> = {
                                      reviewStageLabels: nextStages,
                                    };
                                    if (stageAll.length > 0) {
                                      patch.reviewLabels = stageAll;
                                    }
                                    updateProject(proj.id, patch);
                                  }}
                                />

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                  <label className="space-y-1">
                                    <span
                                      style={{
                                        color: "var(--collie-text-secondary)",
                                      }}
                                    >
                                      标签前缀（兼容筛选）
                                    </span>
                                    <input
                                      type="text"
                                      value={proj.reviewLabelPrefix}
                                      onChange={(e) =>
                                        updateProject(proj.id, {
                                          reviewLabelPrefix: e.target.value,
                                        })
                                      }
                                      placeholder="ai-review"
                                      className="glass-input w-full h-8 px-2.5 rounded-lg text-[12.5px] font-mono"
                                    />
                                  </label>
                                  <label className="space-y-1 sm:col-span-2">
                                    <span
                                      style={{
                                        color: "var(--collie-text-secondary)",
                                      }}
                                    >
                                      审核标签列表（逗号分隔）
                                    </span>
                                    <ReviewLabelsInput
                                      labels={proj.reviewLabels}
                                      onCommit={(labels) =>
                                        updateProject(proj.id, {
                                          reviewLabels: labels,
                                        })
                                      }
                                    />
                                  </label>
                                  <label className="space-y-1 sm:col-span-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <span
                                        style={{
                                          color: "var(--collie-text-secondary)",
                                        }}
                                      >
                                        审核服务 /healthz URL（可选）
                                      </span>
                                      <span
                                        className="text-[11px]"
                                        style={{
                                          color: "var(--collie-text-muted)",
                                        }}
                                      >
                                        留空不显示状态徽章
                                      </span>
                                    </div>
                                    <input
                                      type="text"
                                      value={proj.reviewBotHealthUrl ?? ""}
                                      onChange={(e) =>
                                        updateProject(proj.id, {
                                          reviewBotHealthUrl:
                                            e.target.value.trim() || null,
                                        })
                                      }
                                      placeholder="例如 http://127.0.0.1:4789/healthz"
                                      className="glass-input w-full h-8 px-2.5 rounded-lg text-[12.5px] font-mono"
                                    />
                                  </label>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </>
            )}

            {/* TAB 2: AI 与周报 */}
            {tab === "ai" && (
              <div className="space-y-5">
                {/* Card 1: AI Engine */}
                <section
                  className="rounded-xl border p-4 space-y-4"
                  style={{
                    borderColor: "var(--collie-border)",
                    background: "var(--collie-glass-strong)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[14.5px] font-semibold">周报 AI 引擎</h3>
                      <p
                        className="text-[12px] mt-0.5"
                        style={{ color: "var(--collie-text-muted)" }}
                      >
                        {aiProvider === "codex"
                          ? "调用本机 codex exec，复用 ~/.codex 配置；找不到 codex 时自动回退"
                          : "OpenAI 兼容接口；留空时按模板直接整理本地周报"}
                      </p>
                    </div>

                    <SlidingSegmented
                      value={aiProvider}
                      onChange={handleSwitchAiProvider}
                      size="sm"
                      options={[
                        { value: "codex", label: "Codex CLI" },
                        { value: "openai", label: "OpenAI 接口" },
                      ]}
                    />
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
                                已安全保存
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
                                  ? "输入新的 API Key 覆盖（留空沿用已存 Key）"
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
                              {savingApiKey ? "保存中" : "保存 Key"}
                            </button>
                          </div>
                        </div>
                      </>
                    )}

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: "var(--collie-text-secondary)" }}>
                          {aiProvider === "codex"
                            ? "Codex 模型"
                            : "对话模型"}
                        </span>
                        {fetchedModels.length > 0 && (
                          <span className="collie-mono-meta">
                            已拉取 {fetchedModels.length} 个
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
                                      ? "暂无模型列表，点击「拉取模型」读取本机 Codex 模型"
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
                          className="glass-pill h-9 px-3 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0"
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
                          className="glass-pill h-9 px-3 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5 shrink-0"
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

                {/* Card 2: Weekly Strategy & Templates */}
                <section
                  className="rounded-xl border p-4 space-y-4"
                  style={{
                    borderColor: "var(--collie-border)",
                    background: "var(--collie-glass-strong)",
                  }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-[14.5px] font-semibold">周报策略与模板</h3>
                    <button
                      type="button"
                      onClick={addTemplate}
                      className="collie-ghost h-8 px-2.5 rounded-lg inline-flex items-center gap-1 text-[12.5px] font-medium"
                      style={{ color: "var(--collie-accent-text)" }}
                    >
                      <Plus className="w-3.5 h-3.5" strokeWidth={1.8} />
                      新增模板
                    </button>
                  </div>

                  <div
                    className="rounded-xl p-3 flex flex-wrap items-center justify-between gap-3"
                    style={{ background: "var(--collie-glass-subtle)" }}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className="text-[12.5px] font-medium"
                        style={{ color: "var(--collie-text-secondary)" }}
                      >
                        默认时间范围
                      </span>
                      <SlidingSegmented
                        value={draft.weeklyReport.defaultMode}
                        onChange={(defaultMode) =>
                          setDraft({
                            ...draft,
                            weeklyReport: {
                              ...draft.weeklyReport,
                              defaultMode,
                            },
                          })
                        }
                        size="xs"
                        options={[
                          { value: "lookback_days", label: "按天数倒推" },
                          { value: "this_week", label: "本周一至今" },
                        ]}
                      />
                    </div>

                    <label
                      className={`inline-flex items-center gap-2 text-[12.5px] transition-opacity ${
                        draft.weeklyReport.defaultMode === "lookback_days"
                          ? "opacity-100"
                          : "opacity-45"
                      }`}
                      style={{ color: "var(--collie-text-secondary)" }}
                    >
                      <span>倒推</span>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        disabled={
                          draft.weeklyReport.defaultMode !== "lookback_days"
                        }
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
                        className="glass-input h-7 w-14 px-2 rounded-lg text-[12.5px] font-mono tabular-nums text-center"
                      />
                      <span>天</span>
                    </label>
                  </div>

                  {draft.weeklyReport.templates.length > 0 && activeTemplate && (
                    <div className="space-y-3">
                      {draft.weeklyReport.templates.length <= 4 ? (
                        <SlidingSegmented
                          value={activeTemplate.id}
                          onChange={setSelectedTemplateId}
                          size="sm"
                          options={draft.weeklyReport.templates.map((tpl) => ({
                            value: tpl.id,
                            label: tpl.name || "未命名模板",
                          }))}
                        />
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {draft.weeklyReport.templates.map((tpl) => (
                            <button
                              key={tpl.id}
                              type="button"
                              onClick={() => setSelectedTemplateId(tpl.id)}
                              className="h-8 px-3 rounded-lg text-[12.5px] font-medium transition-colors"
                              style={{
                                background:
                                  activeTemplate.id === tpl.id
                                    ? "var(--collie-accent-soft)"
                                    : "var(--collie-glass-subtle)",
                                color:
                                  activeTemplate.id === tpl.id
                                    ? "var(--collie-accent-text)"
                                    : "var(--collie-text-secondary)",
                              }}
                            >
                              {tpl.name}
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={activeTemplate.name}
                            onChange={(e) =>
                              updateTemplate(activeTemplate.id, {
                                name: e.target.value,
                              })
                            }
                            placeholder="模板名称"
                            className="glass-input flex-1 h-9 px-3 rounded-lg text-[13px] font-medium"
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
                              title="删除此模板"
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
                          rows={7}
                          className="glass-input w-full rounded-xl p-3 font-mono text-[12.5px] leading-[1.6] resize-none"
                        />
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* TAB 3: 通用 */}
            {tab === "general" && (
              <section
                className="rounded-xl border divide-y"
                style={{
                  borderColor: "var(--collie-border)",
                  background: "var(--collie-glass-strong)",
                }}
              >
                <div
                  className="p-4 flex items-center justify-between gap-4"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div>
                    <div className="font-medium text-[14px]">外观主题</div>
                    <div
                      className="text-[12px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      纯白浅色与深色炭灰自适应切换
                    </div>
                  </div>
                  <SlidingSegmented
                    value={draft.theme}
                    onChange={(theme) => setDraft({ ...draft, theme })}
                    size="sm"
                    options={[
                      { value: "system", label: "跟随系统" },
                      { value: "light", label: "浅色" },
                      { value: "dark", label: "深色" },
                    ]}
                  />
                </div>

                <div
                  className="p-4 flex items-center justify-between gap-4"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div>
                    <div className="font-medium text-[14px]">全局快捷键</div>
                    <div
                      className="text-[12px] mt-0.5"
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
                    className="glass-input w-40 h-9 px-3 rounded-lg font-mono text-[13px] text-center"
                  />
                </div>

                <div
                  className="p-4 flex items-center justify-between gap-4"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div>
                    <div className="font-medium text-[14px]">演示模式</div>
                    <div
                      className="text-[12px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      使用内置仿真数据体验全部交互
                    </div>
                  </div>
                  <SlidingSwitch
                    checked={draft.demoMode}
                    onChange={(v) => void handleToggleDemoMode(v)}
                    ariaLabel="切换演示模式"
                  />
                </div>
              </section>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="px-6 h-14 border-t flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <span
            className="text-[12px]"
            style={{ color: "var(--collie-text-muted)" }}
          >
            {isDirty ? "有未保存的修改" : "所有设置已同步"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              className="glass-pill h-9 px-4 rounded-xl text-[13px] font-medium"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveAll()}
              className="glass-btn-primary h-9 px-5 rounded-xl text-[13px] font-medium inline-flex items-center gap-1.5"
            >
              {saving && (
                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} />
              )}
              {saving ? "保存中" : "保存设置"}
            </button>
          </div>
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
  const joined = labels.join(", ");

  useEffect(() => {
    setText((prev) => {
      const prevNorm = prev
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .join(", ");
      return prevNorm === joined ? prev : joined;
    });
  }, [joined]);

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
      placeholder="ai-review::needed, ai-review::ready-for-human, ai-review::changes-requested"
      className="glass-input w-full h-8 px-2.5 rounded-lg text-[12.5px] font-mono"
    />
  );
}

function ReviewStageLabelsEditor({
  stageLabels,
  projectLabels,
  onChange,
}: {
  stageLabels: MrReviewStageLabels | null;
  projectLabels: LabelInfo[];
  onChange: (next: MrReviewStageLabels | null) => void;
}) {
  const [pickerField, setPickerField] = useState<
    keyof MrReviewStageLabels | null
  >(null);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pickerField) return;
    const onOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerField(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setPickerField(null);
      }
    };
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [pickerField]);

  const current: MrReviewStageLabels = {
    pending: stageLabels?.pending ?? [],
    running: stageLabels?.running ?? [],
    changesRequested: stageLabels?.changesRequested ?? [],
    needsHuman: stageLabels?.needsHuman ?? [],
    readyForHuman: stageLabels?.readyForHuman ?? [],
  };

  const hasAnyCustom = getAllStageConfiguredLabels(stageLabels).length > 0;

  const updateField = (
    field: keyof MrReviewStageLabels,
    values: string[]
  ) => {
    const cleaned = Array.from(
      new Set(values.map((s) => s.trim()).filter(Boolean))
    );
    const next: MrReviewStageLabels = { ...current, [field]: cleaned };
    const isEmpty = getAllStageConfiguredLabels(next).length === 0;
    onChange(isEmpty ? null : next);
  };

  const toggleProjectLabel = (
    field: keyof MrReviewStageLabels,
    labelName: string
  ) => {
    const list = current[field];
    const exists = list.some(
      (n) => n.toLowerCase() === labelName.toLowerCase()
    );
    const next = exists
      ? list.filter((n) => n.toLowerCase() !== labelName.toLowerCase())
      : [...list, labelName];
    updateField(field, next);
  };

  return (
    <div
      className="rounded-xl p-3 space-y-2.5"
      style={{ background: "var(--collie-glass-subtle)" }}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <div
            className="text-[12px] font-medium"
            style={{ color: "var(--collie-text-secondary)" }}
          >
            MR 审核状态列映射（留空默认识别 ai-review 协议）
          </div>
          <div
            className="text-[11px] mt-0.5"
            style={{ color: "var(--collie-text-muted)" }}
          >
            支持任意英文/中文标签，逗号分隔；「待审核」首项将作为「请求 AI 审核」触发标签
          </div>
        </div>
        {hasAnyCustom && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="text-[11.5px] shrink-0 hover:underline"
            style={{ color: "var(--collie-text-muted)" }}
          >
            恢复默认
          </button>
        )}
      </div>

      <div className="space-y-2">
        {MR_REVIEW_BOARD_COLUMNS.map((col) => {
          const field = col.stageField;
          const values = current[field];
          const defaultPlaceholder =
            DEFAULT_MR_REVIEW_STAGE_LABELS[field].join(", ");
          const pickerOpen = pickerField === field;

          return (
            <div
              key={col.key}
              className="grid grid-cols-1 sm:grid-cols-[120px_1fr] items-center gap-2"
            >
              <div className="inline-flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: col.color }}
                />
                <span
                  className="text-[12px] font-medium truncate"
                  style={{ color: "var(--collie-text-primary)" }}
                >
                  {col.title}
                </span>
              </div>

              <div className="flex items-center gap-1.5 min-w-0">
                <StageLabelsRowInput
                  values={values}
                  placeholder={`默认：${defaultPlaceholder}`}
                  onCommit={(nextVals) => updateField(field, nextVals)}
                />

                {projectLabels.length > 0 && (
                  <div
                    className="relative shrink-0"
                    ref={pickerOpen ? pickerRef : undefined}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setPickerField(pickerOpen ? null : field)
                      }
                      className="glass-pill h-8 px-2.5 rounded-lg text-[11.5px] font-medium inline-flex items-center gap-1 shrink-0"
                      title="从当前项目 GitLab 标签勾选"
                    >
                      <span>选标签</span>
                      <ChevronDown className="w-3 h-3" strokeWidth={1.6} />
                    </button>

                    {pickerOpen && (
                      <div
                        data-collie-menu-open="true"
                        className="glass-popover absolute right-0 top-9 w-60 rounded-xl p-1.5 z-50"
                      >
                        <div className="max-h-56 overflow-y-auto collie-scroll space-y-0.5">
                          {projectLabels.map((lbl) => {
                            const checked = values.some(
                              (v) =>
                                v.toLowerCase() === lbl.name.toLowerCase()
                            );
                            return (
                              <button
                                key={lbl.name}
                                type="button"
                                onClick={() =>
                                  toggleProjectLabel(field, lbl.name)
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-[12px] transition-colors hover:bg-[var(--collie-glass-subtle)]"
                                style={{
                                  background: checked
                                    ? "var(--collie-accent-soft)"
                                    : "transparent",
                                  color: checked
                                    ? "var(--collie-accent-text)"
                                    : "var(--collie-text-primary)",
                                }}
                              >
                                <span className="inline-flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: lbl.color }}
                                  />
                                  <span className="truncate font-medium">
                                    {lbl.name}
                                  </span>
                                </span>
                                {checked && (
                                  <Check
                                    className="w-3.5 h-3.5 shrink-0"
                                    strokeWidth={1.8}
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function StageLabelsRowInput({
  values,
  placeholder,
  onCommit,
}: {
  values: string[];
  placeholder: string;
  onCommit: (next: string[]) => void;
}) {
  const joined = values.join(", ");
  const [text, setText] = useState(joined);

  useEffect(() => {
    setText((prev) => {
      const prevNorm = prev
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .join(", ");
      return prevNorm === joined ? prev : joined;
    });
  }, [joined]);

  return (
    <input
      type="text"
      value={text}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        onCommit(
          raw
            .split(/[,，]/)
            .map((s) => s.trim())
            .filter(Boolean)
        );
      }}
      placeholder={placeholder}
      className="glass-input flex-1 min-w-0 h-8 px-2.5 rounded-lg text-[12px] font-mono"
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
                  className="h-7 px-2.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 transition-all duration-150 border"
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
                  {isIncluded && <Check className="w-3 h-3" strokeWidth={2} />}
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
          placeholder="留空用默认，或填写完成起始列标签（如 Done、rc-ready）"
          className="glass-input w-full h-9 px-2.5 rounded-lg text-[12.5px] font-mono"
        />
      )}
    </div>
  );
}
