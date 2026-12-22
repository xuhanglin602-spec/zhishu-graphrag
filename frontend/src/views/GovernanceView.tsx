import React, { useEffect, useState } from 'react';
import {
  CheckCircle,
  Cloud,
  Database,
  Pulse,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  Trash,
} from '@phosphor-icons/react';
import { apiRequest } from '../api';
import type { CloudModeDef, FeatureFlag, RoleDef, TenantSummary, TraceRecord } from '../types';

interface GovernanceViewProps {
  tenantId: string;
  role: string;
  initialTab?: string;
  onGlobalChange: () => void;
  onError: (msg: string) => void;
}

interface GovernanceOverview {
  is_super_admin: boolean;
  tenants: TenantSummary[];
  roles_matrix: Record<string, RoleDef>;
  feature_flags: Record<string, FeatureFlag>;
  cloud_mode: string;
  cloud_modes: Record<string, CloudModeDef>;
  traces: TraceRecord[];
  cost_by_model: Array<{ model: string; tier: string; calls: number; tokens: number; cost_cny: number }>;
}

export const GovernanceView: React.FC<GovernanceViewProps> = ({
  tenantId,
  role,
  initialTab = 'tenants',
  onGlobalChange,
  onError,
}) => {
  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const [data, setData] = useState<GovernanceOverview | null>(null);
  const [selectedTrace, setSelectedTrace] = useState<TraceRecord | null>(null);
  const [metricsText, setMetricsText] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const res = await apiRequest<GovernanceOverview>('/api/governance/overview', { tenantId, role });
      setData(res);
      if (res.traces.length > 0 && !selectedTrace) {
        setSelectedTrace(res.traces[0]);
      }
    } catch (err) {
      onError((err as Error).message);
    }
  };

  useEffect(() => {
    setSelectedTrace(null);
    loadData();
  }, [tenantId, role]);

  const handleToggleFlag = async (key: string, enabled: boolean) => {
    try {
      await apiRequest('/api/governance/flags', {
        method: 'POST',
        tenantId,
        role,
        body: { key, enabled },
      });
      await loadData();
      onGlobalChange();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleSetCloud = async (mode: string) => {
    try {
      await apiRequest('/api/governance/cloud-mode', {
        method: 'POST',
        tenantId,
        role,
        body: { mode },
      });
      await loadData();
      onGlobalChange();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleClearCache = async () => {
    try {
      await apiRequest('/api/governance/cache/clear', { method: 'POST', tenantId, role });
      await loadData();
      onGlobalChange();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleLoadMetrics = async () => {
    try {
      const res = await fetch('/metrics');
      setMetricsText(await res.text());
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleResetDb = async () => {
    try {
      await apiRequest('/api/governance/reset', { method: 'POST', tenantId, role });
      setMetricsText(null);
      await loadData();
      onGlobalChange();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  if (!data) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        正在加载管控平台数据...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'tenants', label: '多租户隔离', icon: Database },
            { id: 'rbac', label: '权限体系 (三角色)', icon: ShieldCheck },
            { id: 'trace', label: '可观测 Trace · 成本', icon: Pulse },
            { id: 'flags', label: '降级开关 (Feature Flag)', icon: ToggleLeft },
            { id: 'cloud', label: '公有云 / 私有云 / 混合云', icon: Cloud },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon size={16} weight={active ? 'fill' : 'duotone'} />
                {item.label}
              </button>
            );
          })}
        </div>
        {!data.is_super_admin ? (
          <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
            当前为租户管理员视图：仅可见本租户数据，全局降级开关与云部署需平台超管权限
          </span>
        ) : (
          <button
            type="button"
            onClick={handleResetDb}
            className="cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            重置 SQLite 演示库
          </button>
        )}
      </div>

      {/* TAB 1: 多租户隔离 */}
      {tab === 'tenants' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {data.tenants.map((t) => {
              const budgetPct = Math.min(100, Math.round((t.quota.spent_cny / t.quota.monthly_budget_cny) * 100));
              return (
                <div
                  key={t.id}
                  className={`rounded-2xl border bg-white p-5 ${
                    t.id === tenantId ? 'border-blue-400 ring-2 ring-blue-100' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-sm font-bold text-slate-900">{t.name}</div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {t.industry} · {t.tier}
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        t.cloud_sensitivity === 'high'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-blue-50 text-blue-700'
                      }`}
                    >
                      {t.cloud_sensitivity === 'high' ? '高敏合规隔离' : '标准隔离'}
                    </span>
                  </div>

                  <div className="mt-4 space-y-2 rounded-xl bg-slate-50 p-3 font-mono text-[11px] text-slate-700">
                    <div className="flex justify-between">
                      <span className="text-slate-400">数据隔离</span>
                      <span>
                        {t.doc_count} 文档 · {t.node_count} 实体
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">索引隔离</span>
                      <span>{t.quota.index_namespace}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">图存储空间</span>
                      <span>{t.quota.graph_namespace}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">缓存隔离</span>
                      <span>
                        {t.quota.cache_namespace} ({t.cache_entries ?? 0} 条)
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">算力资源池</span>
                      <span>{t.quota.cpu_pool}</span>
                    </div>
                  </div>

                  <div className="mt-4">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-500">月度预算消耗</span>
                      <span className="font-semibold tabular-nums text-slate-800">
                        ¥{t.quota.spent_cny.toFixed(2)} / ¥{t.quota.monthly_budget_cny} ({budgetPct}%)
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-blue-600" style={{ width: `${budgetPct}%` }} />
                    </div>
                  </div>

                  {t.id === tenantId && (
                    <button
                      type="button"
                      onClick={handleClearCache}
                      className="mt-4 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Trash size={14} /> 清空本租户隔离语义缓存
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: 三角色 RBAC */}
      {tab === 'rbac' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-bold text-slate-900">三角色 RBAC 权限体系矩阵（可在顶部导航栏实时切换验证拦截）</h3>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            {Object.values(data.roles_matrix).map((r) => (
              <div
                key={r.id}
                className={`rounded-2xl border p-4 ${
                  r.id === role ? 'border-blue-400 bg-blue-50/40' : 'border-slate-200 bg-slate-50/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">{r.name}</span>
                  <span className="font-mono text-[11px] text-slate-500">{r.id}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{r.description}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {r.permissions.map((p) => (
                    <span
                      key={p}
                      className="rounded-md bg-white px-2 py-0.5 font-mono text-[10px] text-slate-700 ring-1 ring-slate-200"
                    >
                      {p}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: 可观测 Trace & 成本统计 */}
      {tab === 'trace' && (
        <div className="space-y-4">
          {/* Cost Summary by Model */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            {data.cost_by_model.map((m) => (
              <div key={m.model} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-semibold text-orange-700">{m.tier}</div>
                <div className="mt-0.5 text-sm font-bold text-slate-900">{m.model}</div>
                <div className="mt-2 flex items-baseline justify-between text-xs tabular-nums">
                  <span className="text-slate-500">
                    {m.calls} 次 · {m.tokens.toLocaleString()} tok
                  </span>
                  <span className="font-bold text-slate-900">¥{m.cost_cny.toFixed(4)}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-7">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">全链路调用 Trace 列表 ({data.traces.length})</span>
                <button
                  type="button"
                  onClick={handleLoadMetrics}
                  className="cursor-pointer rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                >
                  查看 Prometheus /metrics
                </button>
              </div>
              {metricsText && (
                <pre className="mb-3 max-h-40 overflow-auto rounded-xl bg-slate-900 p-3 font-mono text-[10.5px] leading-relaxed text-emerald-300">
                  {metricsText}
                </pre>
              )}
              <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                {data.traces.map((tr) => (
                  <button
                    key={tr.trace_id}
                    type="button"
                    onClick={() => setSelectedTrace(tr)}
                    className={`w-full cursor-pointer rounded-xl border p-3 text-left text-xs transition ${
                      selectedTrace?.trace_id === tr.trace_id
                        ? 'border-blue-400 bg-blue-50/50'
                        : 'border-slate-200/80 bg-slate-50/50 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-slate-400">{tr.trace_id}</span>
                        <span className="rounded bg-white px-1.5 py-0.5 font-medium text-blue-700 ring-1 ring-slate-200">
                          {tr.scenario}
                        </span>
                        {tr.cache_hit && (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700">
                            Cache Hit
                          </span>
                        )}
                      </div>
                      <span className="tabular-nums text-slate-500">
                        {tr.total_ms}ms · ¥{tr.cost_cny.toFixed(4)} · {tr.timestamp}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-medium text-slate-800">{tr.query}</div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      租户：{tr.tenant_id} · 模型：{tr.model_used}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-5">
              <div className="mb-3 text-sm font-bold text-slate-900">Span 耗时瀑布图详情</div>
              {selectedTrace ? (
                <div className="space-y-3">
                  <div className="rounded-xl bg-slate-50 p-3 text-xs">
                    <div className="font-bold text-slate-900">{selectedTrace.query}</div>
                    <div className="mt-1 tabular-nums text-slate-500">
                      Trace: {selectedTrace.trace_id} · 总耗时 {selectedTrace.total_ms}ms · Tokens{' '}
                      {selectedTrace.prompt_tokens + selectedTrace.completion_tokens}
                    </div>
                  </div>
                  <div className="space-y-2.5">
                    {selectedTrace.spans.map((sp, i) => {
                      const pct = Math.max(
                        8,
                        Math.round((sp.duration_ms / Math.max(1, selectedTrace.total_ms)) * 100)
                      );
                      return (
                        <div key={i} className="text-xs">
                          <div className="flex justify-between font-medium text-slate-700">
                            <span>{sp.name}</span>
                            <span className="tabular-nums text-slate-500">{sp.duration_ms}ms</span>
                          </div>
                          <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${
                                sp.status === 'hit'
                                  ? 'bg-emerald-500'
                                  : sp.status === 'degraded'
                                  ? 'bg-amber-400'
                                  : 'bg-blue-600'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400">{sp.detail}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-400">选择左侧任意 Trace 查看各阶段耗时拆解</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: 降级开关 (Feature Flag) */}
      {tab === 'flags' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-slate-900">全局降级开关 (Feature Flag) — 修改即刻对全平台生效</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              例如关闭「图谱召回」或开启「高负载模型降级」，可立即在应用场景与评测平台中观察检索路径、路由模型与基线回归分数的真实变化。
            </p>
          </div>
          <div className="space-y-3">
            {Object.values(data.feature_flags).map((flag) => (
              <div
                key={flag.key}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4"
              >
                <div className="max-w-2xl">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">{flag.label}</span>
                    <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-slate-500 ring-1 ring-slate-200">
                      {flag.key}
                    </span>
                    <span className="rounded bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                      影响：{flag.impact}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{flag.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleFlag(flag.key, !flag.enabled)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                    flag.enabled
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                      : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                  }`}
                >
                  {flag.enabled ? <ToggleRight size={18} weight="fill" /> : <ToggleLeft size={18} weight="fill" />}
                  {flag.enabled ? '已开启 ON' : '已关闭 OFF'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: 公有云 / 私有云 / 混合云 */}
      {tab === 'cloud' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {Object.values(data.cloud_modes).map((cm) => {
            const active = data.cloud_mode === cm.id;
            return (
              <div
                key={cm.id}
                className={`flex flex-col justify-between rounded-2xl border bg-white p-5 transition ${
                  active ? 'border-blue-500 ring-2 ring-blue-100' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-base font-bold text-slate-900">{cm.name}</span>
                    {active && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2.5 py-0.5 text-xs font-semibold text-white">
                        <CheckCircle size={13} weight="fill" /> 当前运行形态
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{cm.tagline}</p>

                  <div className="mt-4 space-y-2 rounded-xl bg-slate-50 p-3.5 text-xs">
                    <div>
                      <span className="font-semibold text-slate-800">数据驻留：</span>
                      <span className="text-slate-600">{cm.data_residency}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-800">索引隔离：</span>
                      <span className="text-slate-600">{cm.index_isolation}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-800">模型边界：</span>
                      <span className="text-slate-600">{cm.model_policy}</span>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {cm.compliance.map((c) => (
                      <span
                        key={c}
                        className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={active}
                  onClick={() => handleSetCloud(cm.id)}
                  className={`mt-5 w-full cursor-pointer rounded-xl py-2.5 text-xs font-bold transition ${
                    active
                      ? 'cursor-default bg-slate-100 text-slate-400'
                      : 'bg-blue-600 text-white hover:bg-blue-700'
                  }`}
                >
                  {active ? '已生效' : `切换至 ${cm.name} 拓扑`}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
