import React, { useCallback, useEffect, useState } from 'react';
import {
  Brain,
  Buildings,
  Cloud,
  Cube,
  GitBranch,
  LockSimple,
  PlugsConnected,
  ShieldCheck,
  Sparkle,
  SquaresFour,
  UserCircle,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { apiRequest, setActiveBearerToken } from './api';
import type { BootstrapData, NavSection } from './types';
import { ArchitectureView } from './views/ArchitectureView';
import { GovernanceView } from './views/GovernanceView';
import { IntegrationView } from './views/IntegrationView';
import { ModelsView } from './views/ModelsView';
import { ScenariosView } from './views/ScenariosView';
import { WorkbenchView } from './views/WorkbenchView';

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  sub: string;
  icon: React.ComponentType<{ size?: number; weight?: 'duotone' | 'fill' | 'regular' }>;
  requiredPerm?: string;
  accent?: 'blue' | 'orange';
}> = [
  { id: 'architecture', label: '架构全景', sub: '实时交互蓝图', icon: SquaresFour },
  { id: 'scenarios', label: '应用场景', sub: '问答 · 对话 · 检索 · 运营', icon: Sparkle, requiredPerm: 'app:qa' },
  { id: 'integration', label: '集成平台', sub: '网关 · 路由 · 限流 · 对接', icon: PlugsConnected, requiredPerm: 'integration:gateway' },
  { id: 'workbench', label: '作业平台', sub: '检索 · 图谱 · 任务 · 评测', icon: GitBranch, requiredPerm: 'workbench:retrieval' },
  { id: 'governance', label: '管控平台', sub: '隔离 · 权限 · Trace · 降级', icon: ShieldCheck, requiredPerm: 'governance:trace' },
  { id: 'models', label: '模型平台', sub: '分层路由 · 嵌入 · 抽取', icon: Brain, requiredPerm: 'model:embedding', accent: 'orange' },
];

export default function App() {
  const [tenantId, setTenantId] = useState('tenant-star');
  const [role, setRole] = useState<'super_admin' | 'tenant_admin' | 'member'>('super_admin');
  const [section, setSection] = useState<NavSection>('architecture');
  const [subTab, setSubTab] = useState<string | undefined>(undefined);
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeJwt, setActiveJwt] = useState<string | null>(null);

  const handleMountJwt = useCallback((token: string | null) => {
    setActiveBearerToken(token);
    setActiveJwt(token);
  }, []);

  const showError = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const loadBootstrap = useCallback(async () => {
    try {
      const data = await apiRequest<BootstrapData>('/api/bootstrap', { tenantId, role });
      setBootstrap(data);
    } catch (err) {
      showError(`连接后端服务失败：${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, [tenantId, role, showError]);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  const handleNavigate = (targetSection: NavSection, targetSubTab?: string) => {
    setSection(targetSection);
    setSubTab(targetSubTab);
  };

  const hasPerm = (perm?: string) => {
    if (!perm || !bootstrap) return true;
    return bootstrap.active_role.permissions.includes(perm);
  };

  const activeNavItem = NAV_ITEMS.find((n) => n.id === section);
  const sectionAllowed = hasPerm(activeNavItem?.requiredPerm);

  return (
    <div className="min-h-screen bg-[#F5F8FC] text-slate-900">
      {/* Top Global Command Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 lg:px-6">
          {/* Brand */}
          <button
            type="button"
            onClick={() => handleNavigate('architecture')}
            className="flex cursor-pointer items-center gap-2.5 text-left"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-cyan-600 text-white shadow-xs">
              <Cube size={20} weight="duotone" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-slate-900">智枢 GraphRAG</span>
                <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-700">
                  v2.0
                </span>
              </div>
              <div className="text-[11px] text-slate-500">企业级多租户知识问答与图谱应用平台</div>
            </div>
          </button>

          {/* Global Controls: Tenant Isolation Switcher + 3-Role RBAC + Cloud Badge */}
          <div className="flex flex-wrap items-center gap-2.5">
            {bootstrap && (
              <>
                <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <Buildings size={15} weight="duotone" className="text-blue-600" />
                  <label htmlFor="tenant-select" className="text-[11px] font-medium text-slate-500">
                    租户隔离
                  </label>
                  <select
                    id="tenant-select"
                    value={tenantId}
                    onChange={(e) => setTenantId(e.target.value)}
                    className="cursor-pointer bg-transparent text-xs font-bold text-slate-800 outline-none"
                  >
                    {bootstrap.tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <UserCircle size={15} weight="duotone" className="text-cyan-600" />
                  <label htmlFor="role-select" className="text-[11px] font-medium text-slate-500">
                    三角色
                  </label>
                  <select
                    id="role-select"
                    value={role}
                    onChange={(e) => setRole(e.target.value as 'super_admin' | 'tenant_admin' | 'member')}
                    className="cursor-pointer bg-transparent text-xs font-bold text-slate-800 outline-none"
                  >
                    <option value="super_admin">平台超管</option>
                    <option value="tenant_admin">租户管理员</option>
                    <option value="member">普通成员 (用户端)</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => handleNavigate('governance', 'cloud')}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50/80 px-3 py-1.5 text-xs font-semibold text-blue-800 transition hover:bg-blue-100"
                >
                  <Cloud size={15} weight="duotone" />
                  {bootstrap.cloud_modes[bootstrap.cloud_mode]?.name}
                </button>

                {activeJwt && (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700">
                    <ShieldCheck size={14} weight="fill" />
                    JWT Bearer 生效中
                    <button
                      type="button"
                      title="卸载 JWT 凭证"
                      onClick={() => {
                        handleMountJwt(null);
                        loadBootstrap();
                      }}
                      className="cursor-pointer rounded p-0.5 hover:bg-emerald-100"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace Container */}
      <div className="mx-auto flex max-w-[1600px] flex-col gap-5 px-4 py-5 lg:flex-row lg:px-6">
        {/* Left Sidebar Navigation */}
        <aside className="w-full shrink-0 lg:w-60">
          <nav className="sticky top-20 space-y-1.5 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-2xs">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              const allowed = hasPerm(item.requiredPerm);
              const isOrange = item.accent === 'orange';

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2.5 text-left transition ${
                    active
                      ? isOrange
                        ? 'bg-orange-600 text-white shadow-xs'
                        : 'bg-blue-600 text-white shadow-xs'
                      : allowed
                      ? 'text-slate-700 hover:bg-slate-100/80'
                      : 'text-slate-400 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Icon size={18} weight={active ? 'fill' : 'duotone'} />
                    <div>
                      <div className="text-sm font-bold leading-tight">{item.label}</div>
                      <div
                        className={`mt-0.5 text-[11px] ${
                          active ? 'text-white/85' : 'text-slate-400'
                        }`}
                      >
                        {item.sub}
                      </div>
                    </div>
                  </div>
                  {!allowed && <LockSimple size={14} className="shrink-0 text-slate-400" />}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Content Stage */}
        <main className="min-w-0 flex-1">
          {loading || !bootstrap ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
              正在初始化企业级 GraphRAG 平台状态...
            </div>
          ) : !sectionAllowed ? (
            <div className="rounded-2xl border border-amber-200 bg-white p-10 text-center">
              <LockSimple size={34} weight="duotone" className="mx-auto text-amber-600" />
              <h2 className="mt-3 text-base font-bold text-slate-900">
                RBAC 三角色权限拦截：当前角色「{bootstrap.active_role.name}」无法访问「{activeNavItem?.label}」
              </h2>
              <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500">
                这是架构图中「管控平台 · 权限体系（三角色）」的真实拦截演示。普通成员仅可访问用户端五大应用场景；如需进入集成、作业、管控或模型平台，请在顶部切换为「租户管理员」或「平台超管」。
              </p>
              <div className="mt-5 flex justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleNavigate('scenarios', 'qa')}
                  className="cursor-pointer rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  返回应用场景 (用户端)
                </button>
                <button
                  type="button"
                  onClick={() => setRole('super_admin')}
                  className="cursor-pointer rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  一键切换为平台超管
                </button>
              </div>
            </div>
          ) : (
            <>
              {section === 'architecture' && (
                <ArchitectureView data={bootstrap} onNavigate={handleNavigate} />
              )}
              {section === 'scenarios' && (
                <ScenariosView
                  bootstrap={bootstrap}
                  tenantId={tenantId}
                  role={role}
                  initialTab={subTab}
                  onActivity={loadBootstrap}
                  onError={showError}
                />
              )}
              {section === 'integration' && (
                <IntegrationView
                  tenantId={tenantId}
                  role={role}
                  initialTab={subTab}
                  activeJwt={activeJwt}
                  onMountJwt={(token) => {
                    handleMountJwt(token);
                    loadBootstrap();
                  }}
                  onActivity={loadBootstrap}
                  onError={showError}
                />
              )}
              {section === 'workbench' && (
                <WorkbenchView
                  bootstrap={bootstrap}
                  tenantId={tenantId}
                  role={role}
                  initialTab={subTab}
                  onActivity={loadBootstrap}
                  onError={showError}
                />
              )}
              {section === 'governance' && (
                <GovernanceView
                  tenantId={tenantId}
                  role={role}
                  initialTab={subTab}
                  onGlobalChange={loadBootstrap}
                  onError={showError}
                />
              )}
              {section === 'models' && (
                <ModelsView
                  bootstrap={bootstrap}
                  tenantId={tenantId}
                  role={role}
                  initialTab={subTab}
                  onActivity={loadBootstrap}
                  onError={showError}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Floating Toast Alert */}
      {toast && (
        <div className="fixed right-5 bottom-5 z-50 flex max-w-md items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 shadow-lg">
          <WarningCircle size={18} weight="fill" className="mt-0.5 shrink-0 text-rose-600" />
          <div className="flex-1 leading-relaxed font-medium">{toast}</div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="cursor-pointer text-rose-500 hover:text-rose-800"
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
