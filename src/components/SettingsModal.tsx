import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  FolderGit2,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sliders,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../services/bridge";
import { useCollieStore } from "../stores/useCollieStore";
import type {
  AppSettings,
  CustomLauncher,
  ProjectConfig,
  RemoteProjectOption,
  SourceAccount,
  WeeklyTemplate,
} from "../types/collie";

type SettingsTab = "accounts" | "ai" | "launchers" | "general";

const LAUNCHER_VAR_HINTS = [
  "{repo_path}",
  "{worktree_path}",
  "{base_branch}",
  "{new_branch}",
  "{issue_iid}",
  "{issue_title}",
  "{issue_url}",
  "{prompt_file}",
  "{prompt_text}",
];

export function SettingsModal() {
  const showSettings = useCollieStore((s) => s.showSettings);
  const settings = useCollieStore((s) => s.settings);
  const setShowSettings = useCollieStore((s) => s.setShowSettings);
  const saveSettings = useCollieStore((s) => s.saveSettings);
  const reloadSettingsOnly = useCollieStore((s) => s.reloadSettingsOnly);
  const showToast = useCollieStore((s) => s.showToast);

  const [tab, setTab] = useState<SettingsTab>("accounts");
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);

  // Account editor state
  const [editingAccount, setEditingAccount] = useState<SourceAccount | null>(null);
  const [accountTokenInput, setAccountTokenInput] = useState("");
  const [testingAccountId, setTestingAccountId] = useState<string | null>(null);

  // Remote project browser state
  const [browseAccountId, setBrowseAccountId] = useState<string>("");
  const [remoteSearch, setRemoteSearch] = useState("");
  const [remoteProjects, setRemoteProjects] = useState<RemoteProjectOption[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);

  // Generic AI API Key (write-only)
  const [genericApiKeyInput, setGenericApiKeyInput] = useState("");
  const [savingApiKey, setSavingApiKey] = useState(false);

  // Selected template in AI tab
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");

  useEffect(() => {
    if (showSettings && settings) {
      setDraft(structuredClone(settings));
      setEditingAccount(null);
      setAccountTokenInput("");
      setBrowseAccountId(settings.accounts[0]?.id ?? "");
      setRemoteProjects([]);
      setGenericApiKeyInput("");
      setSelectedTemplateId(settings.weeklyReport.templates[0]?.id ?? "");
    }
  }, [showSettings, settings]);

  if (!showSettings || !draft) return null;

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      const saved = await saveSettings(draft, true);
      if (saved) {
        showToast("设置已保存并同步", "success");
        setShowSettings(false);
      }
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
      setDraft((prev) => {
        if (!prev) return prev;
        const exists = prev.accounts.some((a) => a.id === saved.id);
        return {
          ...prev,
          accounts: exists
            ? prev.accounts.map((a) => (a.id === saved.id ? saved : a))
            : [...prev.accounts, saved],
        };
      });
      if (!browseAccountId) setBrowseAccountId(saved.id);
      setEditingAccount(null);
      setAccountTokenInput("");
      void reloadSettingsOnly();
      showToast("账号已保存（Token 已安全存入钥匙串）", "success");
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
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              accounts: prev.accounts.filter((a) => a.id !== accountId),
              projects: prev.projects.filter((p) => p.accountId !== accountId),
            }
          : prev
      );
      void reloadSettingsOnly();
      showToast("已删除账号", "info");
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
      localRepoPath: null,
      defaultBaseBranch: remote.defaultBranch
        ? `origin/${remote.defaultBranch}`
        : "origin/develop",
      branchTemplate: "feat/issue-{iid}",
      bugBranchTemplate: "fix/issue-{iid}",
      defaultWorkspaceMode: "worktree",
      defaultLauncherId: "t3code",
      reviewLabelPrefix: "review::",
      reviewLabels: [
        "review::pending",
        "review::running",
        "review::changes-requested",
        "review::approved",
      ],
      allowMergeInApp: false,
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
      showToast("通用 AI API Key 已安全存入钥匙串", "success");
    } catch (err) {
      showToast(
        `保存 API Key 失败：${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
    } finally {
      setSavingApiKey(false);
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
      writeToDingtalk: false,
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

  const addCustomLauncher = () => {
    const created: CustomLauncher = {
      id: `launcher-${Date.now().toString(36)}`,
      name: "自定义执行器",
      kind: "custom",
      commandTemplate: 'open -a Terminal "{worktree_path}"',
      terminalApp: null,
    };
    setDraft((prev) =>
      prev
        ? { ...prev, customLaunchers: [...prev.customLaunchers, created] }
        : prev
    );
  };

  const updateLauncher = (id: string, patch: Partial<CustomLauncher>) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            customLaunchers: prev.customLaunchers.map((l) =>
              l.id === id ? { ...l, ...patch } : l
            ),
          }
        : prev
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "var(--collie-backdrop)" }}
      onClick={() => setShowSettings(false)}
    >
      <div
        className="glass-popover w-full max-w-4xl rounded-2xl overflow-hidden flex flex-col h-[84vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-4 py-3 border-b flex items-center justify-between"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <div className="flex items-center gap-2">
            <Settings
              className="w-4 h-4"
              strokeWidth={1.8}
              style={{ color: "var(--collie-accent)" }}
            />
            <h2 className="text-sm font-semibold">Collie 设置</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowSettings(false)}
            className="glass-pill w-7 h-7 rounded-lg flex items-center justify-center"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Navigation + Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <nav
            className="w-44 shrink-0 border-r p-2.5 space-y-1"
            style={{
              borderColor: "var(--collie-border)",
              background: "var(--collie-glass-subtle)",
            }}
          >
            {(
              [
                { id: "accounts", label: "账号与项目", Icon: FolderGit2 },
                { id: "ai", label: "AI 与周报", Icon: Cpu },
                { id: "launchers", label: "执行器", Icon: Terminal },
                { id: "general", label: "通用", Icon: Sliders },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className="w-full h-9 px-2.5 rounded-xl flex items-center gap-2 text-xs font-medium transition-colors"
                style={{
                  background:
                    tab === id ? "var(--collie-accent-soft)" : "transparent",
                  color:
                    tab === id
                      ? "var(--collie-accent-text)"
                      : "var(--collie-text-secondary)",
                }}
              >
                <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
                {label}
              </button>
            ))}
          </nav>

          <div className="flex-1 min-w-0 overflow-y-auto collie-scroll p-4 space-y-5 text-xs">
            {/* TAB 1: 账号与项目 */}
            {tab === "accounts" && (
              <>
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold">GitLab 账号源</h3>
                    <button
                      type="button"
                      onClick={handleStartNewAccount}
                      className="glass-pill h-7 px-2.5 rounded-lg inline-flex items-center gap-1 font-medium"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      添加账号
                    </button>
                  </div>

                  {draft.accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="glass-card rounded-xl p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold">{acc.name}</span>
                          <span
                            className="font-mono text-[11px] truncate"
                            style={{ color: "var(--collie-text-muted)" }}
                          >
                            {acc.baseUrl}
                          </span>
                          {acc.hasToken && (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px]"
                              style={{
                                background: "var(--collie-success-soft)",
                                color: "var(--collie-success)",
                              }}
                            >
                              <KeyRound className="w-2.5 h-2.5" />
                              PAT 已存钥匙串
                            </span>
                          )}
                        </div>
                        {acc.username && (
                          <div
                            className="text-[11px] mt-0.5"
                            style={{ color: "var(--collie-text-muted)" }}
                          >
                            当前用户：@{acc.username}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={testingAccountId === acc.id}
                          onClick={() => void handleTestAccount(acc.id)}
                          className="glass-pill h-7 px-2 rounded-lg text-[11px] inline-flex items-center gap-1"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${
                              testingAccountId === acc.id ? "animate-spin" : ""
                            }`}
                          />
                          测试连接
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAccount({ ...acc });
                            setAccountTokenInput("");
                          }}
                          className="glass-pill h-7 px-2 rounded-lg text-[11px]"
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteAccount(acc.id)}
                          className="glass-pill h-7 w-7 rounded-lg inline-flex items-center justify-center"
                          style={{ color: "var(--collie-danger)" }}
                          title="删除账号"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {editingAccount && (
                    <div
                      className="rounded-xl p-3 border space-y-2.5"
                      style={{
                        background: "var(--collie-glass-subtle)",
                        borderColor: "var(--collie-accent)",
                      }}
                    >
                      <div className="font-semibold">配置 GitLab 账号</div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={editingAccount.name}
                          onChange={(e) =>
                            setEditingAccount({
                              ...editingAccount,
                              name: e.target.value,
                            })
                          }
                          placeholder="显示名称（如 公司内网 GitLab）"
                          className="glass-input h-8 px-2.5 rounded-lg text-xs"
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
                          placeholder="GitLab 地址（如 http://10.52.3.188）"
                          className="glass-input h-8 px-2.5 rounded-lg text-xs font-mono"
                        />
                      </div>
                      <input
                        type="password"
                        value={accountTokenInput}
                        onChange={(e) => setAccountTokenInput(e.target.value)}
                        placeholder={
                          editingAccount.hasToken
                            ? "PAT 已安全存钥匙串（留空保持不变，输入则更新）"
                            : "输入 Personal Access Token（需 api 权限，仅存钥匙串）"
                        }
                        className="glass-input w-full h-8 px-2.5 rounded-lg text-xs font-mono"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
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
                              className="glass-input h-7 w-14 px-2 rounded-md text-xs tabular-nums"
                            />
                          </label>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingAccount(null)}
                            className="glass-pill h-7 px-2.5 rounded-lg"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSaveAccount()}
                            className="glass-btn-primary h-7 px-3 rounded-lg"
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
                  <section className="space-y-2">
                    <h3 className="text-[13px] font-semibold">
                      从远端添加项目
                    </h3>
                    <div className="flex items-center gap-2">
                      <select
                        value={browseAccountId}
                        onChange={(e) => setBrowseAccountId(e.target.value)}
                        className="glass-input h-8 px-2.5 rounded-lg text-xs"
                      >
                        {draft.accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 opacity-60" />
                        <input
                          type="text"
                          value={remoteSearch}
                          onChange={(e) => setRemoteSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              void handleFetchRemoteProjects();
                            }
                          }}
                          placeholder="按项目名过滤..."
                          className="glass-input w-full h-8 pl-8 pr-2.5 rounded-lg text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={loadingRemote || !browseAccountId}
                        onClick={() => void handleFetchRemoteProjects()}
                        className="glass-pill h-8 px-3 rounded-lg font-medium shrink-0"
                      >
                        {loadingRemote ? "拉取中..." : "浏览项目"}
                      </button>
                    </div>

                    {remoteProjects.length > 0 && (
                      <div
                        className="rounded-xl border p-2 max-h-40 overflow-y-auto collie-scroll space-y-1"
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
                              className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg"
                            >
                              <div className="min-w-0">
                                <div className="font-medium truncate">
                                  {rp.name}
                                </div>
                                <div
                                  className="text-[11px] font-mono truncate"
                                  style={{ color: "var(--collie-text-muted)" }}
                                >
                                  {rp.pathWithNamespace}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={alreadyAdded}
                                onClick={() => handleAddRemoteProject(rp)}
                                className="glass-pill h-6 px-2.5 rounded-md text-[11px] shrink-0"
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
                <section className="space-y-2.5">
                  <h3 className="text-[13px] font-semibold">
                    已配置项目（{draft.projects.length}）
                  </h3>
                  {draft.projects.map((proj) => (
                    <div
                      key={proj.id}
                      className="glass-card rounded-xl p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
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
                          <span className="font-semibold truncate">
                            {proj.name}
                          </span>
                          <span
                            className="font-mono text-[11px] truncate"
                            style={{ color: "var(--collie-text-muted)" }}
                          >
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
                          className="glass-pill w-6 h-6 rounded-md inline-flex items-center justify-center"
                          style={{ color: "var(--collie-danger)" }}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span style={{ color: "var(--collie-text-muted)" }}>
                            我的角色
                          </span>
                          <select
                            value={proj.role}
                            onChange={(e) =>
                              updateProject(proj.id, {
                                role: e.target.value as ProjectConfig["role"],
                              })
                            }
                            className="glass-input w-full h-8 px-2 rounded-lg text-xs"
                          >
                            <option value="participant">参与者</option>
                            <option value="manager">管理者（含 Milestone 进度条）</option>
                          </select>
                        </label>

                        <label className="space-y-1">
                          <span style={{ color: "var(--collie-text-muted)" }}>
                            默认执行器
                          </span>
                          <select
                            value={proj.defaultLauncherId}
                            onChange={(e) =>
                              updateProject(proj.id, {
                                defaultLauncherId: e.target.value,
                              })
                            }
                            className="glass-input w-full h-8 px-2 rounded-lg text-xs"
                          >
                            <option value="t3code">T3 Code</option>
                            {draft.customLaunchers.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="space-y-1 col-span-2">
                          <span style={{ color: "var(--collie-text-muted)" }}>
                            本地仓库路径
                          </span>
                          <input
                            type="text"
                            value={proj.localRepoPath ?? ""}
                            onChange={(e) =>
                              updateProject(proj.id, {
                                localRepoPath: e.target.value || null,
                              })
                            }
                            placeholder="/Users/ahao/ai-hub/..."
                            className="glass-input w-full h-8 px-2.5 rounded-lg text-xs font-mono"
                          />
                        </label>

                        <label className="space-y-1">
                          <span style={{ color: "var(--collie-text-muted)" }}>
                            默认母分支
                          </span>
                          <input
                            type="text"
                            value={proj.defaultBaseBranch}
                            onChange={(e) =>
                              updateProject(proj.id, {
                                defaultBaseBranch: e.target.value,
                              })
                            }
                            className="glass-input w-full h-8 px-2 rounded-lg text-xs font-mono"
                          />
                        </label>

                        <label className="space-y-1">
                          <span style={{ color: "var(--collie-text-muted)" }}>
                            分支模板 / Bug 模板
                          </span>
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              value={proj.branchTemplate}
                              onChange={(e) =>
                                updateProject(proj.id, {
                                  branchTemplate: e.target.value,
                                })
                              }
                              className="glass-input h-8 px-2 rounded-lg text-[11px] font-mono"
                            />
                            <input
                              type="text"
                              value={proj.bugBranchTemplate}
                              onChange={(e) =>
                                updateProject(proj.id, {
                                  bugBranchTemplate: e.target.value,
                                })
                              }
                              className="glass-input h-8 px-2 rounded-lg text-[11px] font-mono"
                            />
                          </div>
                        </label>

                        <label className="space-y-1">
                          <span style={{ color: "var(--collie-text-muted)" }}>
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
                            className="glass-input w-full h-8 px-2 rounded-lg text-xs font-mono"
                          />
                        </label>

                        <label className="space-y-1">
                          <span style={{ color: "var(--collie-text-muted)" }}>
                            审核标签列表（逗号分隔）
                          </span>
                          <ReviewLabelsInput
                            labels={proj.reviewLabels}
                            onCommit={(labels) =>
                              updateProject(proj.id, { reviewLabels: labels })
                            }
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </section>
              </>
            )}

            {/* TAB 2: AI 与周报 */}
            {tab === "ai" && (
              <>
                <section className="glass-card rounded-xl p-3.5 space-y-2.5">
                  <h3 className="text-[13px] font-semibold">
                    通道 1：T3 Code 连接（复用现有模型与钉钉 MCP）
                  </h3>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span style={{ color: "var(--collie-text-muted)" }}>
                        T3 Code CLI 路径
                      </span>
                      <input
                        type="text"
                        value={draft.ai.t3CliPath}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            ai: { ...draft.ai, t3CliPath: e.target.value },
                          })
                        }
                        className="glass-input w-full h-8 px-2.5 rounded-lg font-mono text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span style={{ color: "var(--collie-text-muted)" }}>
                        默认周报执行项目目录
                      </span>
                      <input
                        type="text"
                        value={draft.ai.t3WeeklyProjectPath ?? ""}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            ai: {
                              ...draft.ai,
                              t3WeeklyProjectPath: e.target.value || null,
                            },
                          })
                        }
                        placeholder="/Users/ahao/ai-hub/..."
                        className="glass-input w-full h-8 px-2.5 rounded-lg font-mono text-xs"
                      />
                    </label>
                  </div>
                </section>

                <section className="glass-card rounded-xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold">
                      通道 2：非 T3 Code 通用连接（OpenAI 兼容 API）
                    </h3>
                    {draft.ai.genericHasApiKey && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px]"
                        style={{
                          background: "var(--collie-success-soft)",
                          color: "var(--collie-success)",
                        }}
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        API Key 已存钥匙串
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span style={{ color: "var(--collie-text-muted)" }}>
                        Base URL
                      </span>
                      <input
                        type="text"
                        value={draft.ai.genericBaseUrl}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            ai: { ...draft.ai, genericBaseUrl: e.target.value },
                          })
                        }
                        placeholder="https://api.openai.com/v1"
                        className="glass-input w-full h-8 px-2.5 rounded-lg font-mono text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span style={{ color: "var(--collie-text-muted)" }}>
                        Model
                      </span>
                      <input
                        type="text"
                        value={draft.ai.genericModel}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            ai: { ...draft.ai, genericModel: e.target.value },
                          })
                        }
                        placeholder="gpt-4.1-mini"
                        className="glass-input w-full h-8 px-2.5 rounded-lg font-mono text-xs"
                      />
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      value={genericApiKeyInput}
                      onChange={(e) => setGenericApiKeyInput(e.target.value)}
                      placeholder={
                        draft.ai.genericHasApiKey
                          ? "输入新的 API Key 以覆盖钥匙串记录..."
                          : "输入 API Key（安全写入 macOS 钥匙串）"
                      }
                      className="glass-input flex-1 h-8 px-2.5 rounded-lg font-mono text-xs"
                    />
                    <button
                      type="button"
                      disabled={!genericApiKeyInput.trim() || savingApiKey}
                      onClick={() => void handleSaveGenericApiKey()}
                      className="glass-pill h-8 px-3 rounded-lg font-medium shrink-0"
                    >
                      {savingApiKey ? "保存中..." : "存入钥匙串"}
                    </button>
                  </div>
                </section>

                <section className="glass-card rounded-xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold">
                      周报默认策略与模板
                    </h3>
                    <button
                      type="button"
                      onClick={addTemplate}
                      className="glass-pill h-7 px-2.5 rounded-lg inline-flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      新增模板
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span style={{ color: "var(--collie-text-muted)" }}>
                        默认 AI 通道
                      </span>
                      <select
                        value={draft.ai.defaultWeeklyChannel}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            ai: {
                              ...draft.ai,
                              defaultWeeklyChannel: e.target.value as
                                | "t3code"
                                | "generic",
                            },
                          })
                        }
                        className="glass-input w-full h-8 px-2 rounded-lg text-xs"
                      >
                        <option value="t3code">通道 1：T3 Code</option>
                        <option value="generic">通道 2：通用连接</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span style={{ color: "var(--collie-text-muted)" }}>
                        默认倒推策略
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
                        className="glass-input w-full h-8 px-2 rounded-lg text-xs"
                      >
                        <option value="lookback_days">按天数向前倒推</option>
                        <option value="this_week">本周一至今</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span style={{ color: "var(--collie-text-muted)" }}>
                        默认倒推天数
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
                        className="glass-input w-full h-8 px-2.5 rounded-lg text-xs tabular-nums"
                      />
                    </label>
                  </div>

                  {/* Template Editor */}
                  <div className="flex flex-wrap gap-1.5">
                    {draft.weeklyReport.templates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => setSelectedTemplateId(tpl.id)}
                        className="h-7 px-2.5 rounded-lg text-xs border transition-colors"
                        style={{
                          background:
                            activeTemplate?.id === tpl.id
                              ? "var(--collie-accent-soft)"
                              : "var(--collie-glass-subtle)",
                          color:
                            activeTemplate?.id === tpl.id
                              ? "var(--collie-accent-text)"
                              : "var(--collie-text-secondary)",
                          borderColor:
                            activeTemplate?.id === tpl.id
                              ? "var(--collie-accent)"
                              : "var(--collie-border)",
                        }}
                      >
                        {tpl.name}
                      </button>
                    ))}
                  </div>

                  {activeTemplate && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={activeTemplate.name}
                          onChange={(e) =>
                            updateTemplate(activeTemplate.id, {
                              name: e.target.value,
                            })
                          }
                          className="glass-input flex-1 h-8 px-2.5 rounded-lg text-xs"
                        />
                        <label className="inline-flex items-center gap-1.5 shrink-0">
                          <input
                            type="checkbox"
                            checked={activeTemplate.writeToDingtalk}
                            onChange={(e) =>
                              updateTemplate(activeTemplate.id, {
                                writeToDingtalk: e.target.checked,
                              })
                            }
                          />
                          默认写回钉钉
                        </label>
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
                            className="glass-pill h-8 w-8 rounded-lg inline-flex items-center justify-center"
                            style={{ color: "var(--collie-danger)" }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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
                        className="glass-input w-full rounded-xl p-2.5 font-mono text-xs resize-none"
                      />
                    </div>
                  )}
                </section>
              </>
            )}

            {/* TAB 3: 执行器 */}
            {tab === "launchers" && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold">
                    自定义执行器命令模板
                  </h3>
                  <button
                    type="button"
                    onClick={addCustomLauncher}
                    className="glass-pill h-7 px-2.5 rounded-lg inline-flex items-center gap-1 font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    添加执行器
                  </button>
                </div>

                {/* Variable Hints */}
                <div
                  className="rounded-xl p-2.5 border space-y-1"
                  style={{
                    background: "var(--collie-glass-subtle)",
                    borderColor: "var(--collie-border)",
                  }}
                >
                  <div
                    className="text-[11px] font-medium"
                    style={{ color: "var(--collie-text-secondary)" }}
                  >
                    可用命令模板变量占位符：
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {LAUNCHER_VAR_HINTS.map((v) => (
                      <code
                        key={v}
                        className="px-1.5 py-0.5 rounded text-[11px] font-mono border"
                        style={{
                          background: "var(--collie-glass-bg)",
                          borderColor: "var(--collie-border)",
                        }}
                      >
                        {v}
                      </code>
                    ))}
                  </div>
                </div>

                <div className="glass-card rounded-xl p-3 flex items-center justify-between">
                  <div>
                    <div className="font-semibold">T3 Code（内置 L2 深度直连）</div>
                    <div
                      className="text-[11px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      自动调用 t3 thread start / show / send，支持会话状态回传与抽屉续聊
                    </div>
                  </div>
                  <span
                    className="px-2 py-0.5 rounded-md text-[11px]"
                    style={{
                      background: "var(--collie-accent-soft)",
                      color: "var(--collie-accent-text)",
                    }}
                  >
                    内置
                  </span>
                </div>

                {draft.customLaunchers.map((launcher) => (
                  <div
                    key={launcher.id}
                    className="glass-card rounded-xl p-3 space-y-2"
                  >
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={launcher.name}
                        onChange={(e) =>
                          updateLauncher(launcher.id, { name: e.target.value })
                        }
                        placeholder="执行器名称"
                        className="glass-input h-8 px-2.5 rounded-lg text-xs"
                      />
                      <select
                        value={launcher.kind}
                        onChange={(e) =>
                          updateLauncher(launcher.id, {
                            kind: e.target.value as CustomLauncher["kind"],
                          })
                        }
                        className="glass-input h-8 px-2 rounded-lg text-xs"
                      >
                        <option value="terminal_cli">终端 CLI</option>
                        <option value="editor">编辑器 / IDE</option>
                        <option value="custom">自定义命令</option>
                      </select>
                      <div className="flex items-center gap-1.5">
                        {launcher.kind === "terminal_cli" ? (
                          <input
                            type="text"
                            value={launcher.terminalApp ?? ""}
                            onChange={(e) =>
                              updateLauncher(launcher.id, {
                                terminalApp: e.target.value || null,
                              })
                            }
                            placeholder="终端应用（如 Terminal）"
                            className="glass-input flex-1 h-8 px-2 rounded-lg text-xs"
                          />
                        ) : (
                          <div className="flex-1" />
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    customLaunchers:
                                      prev.customLaunchers.filter(
                                        (l) => l.id !== launcher.id
                                      ),
                                  }
                                : prev
                            )
                          }
                          className="glass-pill h-8 w-8 rounded-lg inline-flex items-center justify-center shrink-0"
                          style={{ color: "var(--collie-danger)" }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={launcher.commandTemplate}
                      onChange={(e) =>
                        updateLauncher(launcher.id, {
                          commandTemplate: e.target.value,
                        })
                      }
                      placeholder='例如：codex "$(cat {prompt_file})"'
                      className="glass-input w-full h-8 px-2.5 rounded-lg font-mono text-xs"
                    />
                  </div>
                ))}
              </section>
            )}

            {/* TAB 4: 通用 */}
            {tab === "general" && (
              <section className="glass-card rounded-xl p-4 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold">全局唤出快捷键</div>
                    <div
                      className="text-[11px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      默认 Alt+Shift+K，保存后即时生效
                    </div>
                  </div>
                  <input
                    type="text"
                    value={draft.shortcut}
                    onChange={(e) =>
                      setDraft({ ...draft, shortcut: e.target.value })
                    }
                    className="glass-input w-44 h-8 px-2.5 rounded-lg font-mono text-xs text-center"
                  />
                </div>

                <div
                  className="pt-3 border-t flex items-center justify-between gap-4"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div>
                    <div className="font-semibold">外观主题</div>
                    <div
                      className="text-[11px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      Apple Liquid Glass 液态毛玻璃自适应浅色 / 深色模式
                    </div>
                  </div>
                  <div
                    className="flex items-center p-0.5 rounded-lg border"
                    style={{
                      background: "var(--collie-glass-subtle)",
                      borderColor: "var(--collie-border)",
                    }}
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
                        className="h-7 px-3 rounded-md text-xs font-medium transition-colors"
                        style={{
                          background:
                            draft.theme === opt.id
                              ? "var(--collie-glass-strong)"
                              : "transparent",
                          color:
                            draft.theme === opt.id
                              ? "var(--collie-text-primary)"
                              : "var(--collie-text-muted)",
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  className="pt-3 border-t flex items-center justify-between gap-4"
                  style={{ borderColor: "var(--collie-border)" }}
                >
                  <div>
                    <div className="font-semibold">演示模式（Demo Mode）</div>
                    <div
                      className="text-[11px] mt-0.5"
                      style={{ color: "var(--collie-text-muted)" }}
                    >
                      无内网 GitLab 时使用内置完整仿真数据体验全部交互
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.demoMode}
                      onChange={(e) =>
                        setDraft({ ...draft, demoMode: e.target.checked })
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
          className="px-4 py-3 border-t flex items-center justify-end gap-2"
          style={{ borderColor: "var(--collie-border)" }}
        >
          <button
            type="button"
            onClick={() => setShowSettings(false)}
            className="glass-pill h-8 px-3.5 rounded-xl text-xs font-medium"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveAll()}
            className="glass-btn-primary h-8 px-4 rounded-xl text-xs font-medium"
          >
            {saving ? "保存中..." : "保存设置"}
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
      className="glass-input w-full h-8 px-2 rounded-lg text-xs font-mono"
    />
  );
}
