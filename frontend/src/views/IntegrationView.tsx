import React, { useEffect, useState } from 'react';
import {
  CheckCircle,
  Code,
  Key,
  Lightning,
  PaperPlaneTilt,
  PlugsConnected,
  ShieldCheck,
  WarningOctagon,
} from '@phosphor-icons/react';
import { ApiError, apiRequest } from '../api';

interface IntegrationViewProps {
  tenantId: string;
  role: string;
  initialTab?: string;
  activeJwt?: string | null;
  onMountJwt?: (token: string | null) => void;
  onActivity: () => void;
  onError: (msg: string) => void;
}

interface IntegrationOverview {
  tenant_id: string;
  tenant_name: string;
  rate_limit_rpm: number;
  recent_1m_requests: number;
  rate_limit_enabled: boolean;
  rate_limit_blocks: number;
  api_keys: Array<{ key: string; name: string; role: string; status: string; created_at: string }>;
  webhooks: Array<{
    id: string;
    channel: string;
    endpoint: string;
    status: string;
    latency_ms: number;
    timestamp: string;
    payload_preview: string;
  }>;
  routing_table: Array<{
    tenant_id: string;
    tenant_name: string;
    index_namespace: string;
    graph_namespace: string;
    cache_namespace: string;
    rpm_limit: number;
  }>;
}

export const IntegrationView: React.FC<IntegrationViewProps> = ({
  tenantId,
  role,
  activeJwt,
  onMountJwt,
  onActivity,
  onError,
}) => {
  const [overview, setOverview] = useState<IntegrationOverview | null>(null);
  const [rpmInput, setRpmInput] = useState(20);
  const [probeLogs, setProbeLogs] = useState<Array<{ time: string; ok: boolean; msg: string }>>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyRole, setNewKeyRole] = useState('member');
  const [whChannel, setWhChannel] = useState('飞书机器人 · 研发答疑群');
  const [whEndpoint, setWhEndpoint] = useState('https://open.feishu.cn/open-apis/bot/v2/hook/demo-star');
  const [whMsg, setWhMsg] = useState('触发图谱知识更新通知：新增 4 实体 5 关系');
  const [issuedJwt, setIssuedJwt] = useState<{ access_token: string; claims: Record<string, unknown> } | null>(null);

  const loadOverview = async () => {
    try {
      const data = await apiRequest<IntegrationOverview>('/api/integration/overview', { tenantId, role });
      setOverview(data);
      setRpmInput(data.rate_limit_rpm);
    } catch (err) {
      onError((err as Error).message);
    }
  };

  useEffect(() => {
    loadOverview();
  }, [tenantId, role]);

  const handleUpdateRpm = async () => {
    try {
      await apiRequest('/api/integration/rate-limit', {
        method: 'POST',
        tenantId,
        role,
        body: { rate_limit_rpm: rpmInput },
      });
      await loadOverview();
      onActivity();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleProbe = async (burstCount: number) => {
    for (let i = 0; i < burstCount; i++) {
      try {
        const res = await apiRequest<{
          status: string;
          routed_index: string;
          remaining_rpm: number;
          limit_rpm: number;
          timestamp: string;
        }>('/api/integration/gateway-probe', { method: 'POST', tenantId, role });
        setProbeLogs((prev) => [
          {
            time: res.timestamp,
            ok: true,
            msg: `200 OK · 路由至 ${res.routed_index} · 剩余配额 ${res.remaining_rpm}/${res.limit_rpm}`,
          },
          ...prev.slice(0, 9),
        ]);
      } catch (err) {
        const ae = err as ApiError;
        setProbeLogs((prev) => [
          {
            time: new Date().toLocaleTimeString(),
            ok: false,
            msg: `${ae.status === 429 ? '429 Too Many Requests' : ae.status} · ${ae.message}`,
          },
          ...prev.slice(0, 9),
        ]);
      }
    }
    await loadOverview();
    onActivity();
  };

  const handleCreateKey = async () => {
    if (!newKeyName.trim()) return;
    try {
      await apiRequest('/api/integration/api-keys', {
        method: 'POST',
        tenantId,
        role,
        body: { name: newKeyName.trim(), role: newKeyRole },
      });
      setNewKeyName('');
      await loadOverview();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleIssueJwt = async () => {
    try {
      const res = await apiRequest<{ access_token: string; claims: Record<string, unknown> }>('/api/integration/jwt-issue', {
        method: 'POST',
        tenantId,
        role,
        body: { tenant_id: tenantId, role, subject: 'resume-demo-client' },
      });
      setIssuedJwt(res);
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleTestWebhook = async () => {
    try {
      await apiRequest('/api/integration/webhook-test', {
        method: 'POST',
        tenantId,
        role,
        body: { channel: whChannel, endpoint: whEndpoint, message: whMsg },
      });
      await loadOverview();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  if (!overview) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        正在加载集成平台网关数据...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Row 1: API Gateway Live Control & Burst Test */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck size={20} weight="duotone" className="text-blue-600" />
              <h2 className="text-base font-bold text-slate-900">API 网关 · 鉴权 / 租户路由 / 实时限流</h2>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                overview.rate_limit_enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
              }`}
            >
              {overview.rate_limit_enabled ? '令牌桶限流已开启' : '限流保护已关闭'}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs text-slate-500">当前租户近1分钟请求</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-slate-900">
                {overview.recent_1m_requests}{' '}
                <span className="text-xs font-normal text-slate-500">/ {overview.rate_limit_rpm} RPM</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs text-slate-500">累计限流拦截 (429)</div>
              <div className="mt-1 text-xl font-bold tabular-nums text-amber-600">{overview.rate_limit_blocks}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs text-slate-500">动态调整 RPM 上限</div>
              <div className="mt-1 flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={rpmInput}
                  onChange={(e) => setRpmInput(Number(e.target.value))}
                  className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm font-semibold tabular-nums"
                />
                <button
                  type="button"
                  onClick={handleUpdateRpm}
                  className="cursor-pointer rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-700"
                >
                  应用
                </button>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleProbe(1)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Lightning size={14} weight="fill" /> 单次网关探针请求
            </button>
            <button
              type="button"
              onClick={() => handleProbe(6)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              <WarningOctagon size={14} weight="fill" /> 突发 6 连发压测（可调低 RPM 触发真实 429）
            </button>
          </div>

          {/* Live probe console */}
          <div className="mt-4 rounded-xl bg-slate-900 p-3.5 font-mono text-xs text-slate-200">
            <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
              <span>Gateway Live Access Log</span>
              <span>X-Tenant-Id: {overview.tenant_id}</span>
            </div>
            {probeLogs.length === 0 ? (
              <div className="text-slate-500">点击上方探针按钮实时观察鉴权、租户路由与 429 限流响应...</div>
            ) : (
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {probeLogs.map((l, idx) => (
                  <div key={idx} className={l.ok ? 'text-emerald-400' : 'text-rose-400'}>
                    [{l.time}] {l.msg}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Tenant Routing Table */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <h3 className="text-sm font-bold text-slate-900">多租户隔离路由表 (Tenant Routing)</h3>
          <p className="mt-1 text-xs text-slate-500">
            网关根据 Header <code className="rounded bg-slate-100 px-1">X-Tenant-Id</code> 自动路由至独立索引、图存储与缓存命名空间。
          </p>
          <div className="mt-3 space-y-2.5">
            {overview.routing_table.map((row) => (
              <div
                key={row.tenant_id}
                className={`rounded-xl border p-3 text-xs ${
                  row.tenant_id === overview.tenant_id
                    ? 'border-blue-300 bg-blue-50/50'
                    : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between font-bold text-slate-800">
                  <span>{row.tenant_name}</span>
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-blue-700 ring-1 ring-slate-200">
                    {row.rpm_limit} RPM
                  </span>
                </div>
                <div className="mt-1.5 grid grid-cols-1 gap-1 font-mono text-[11px] text-slate-600">
                  <div>Vector: {row.index_namespace}</div>
                  <div>Graph : {row.graph_namespace}</div>
                  <div>Cache : {row.cache_namespace}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Row 2: API Keys (Admin / User Portal) & Third-party Integration */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="flex items-center gap-2">
            <Key size={18} weight="duotone" className="text-blue-600" />
            <h3 className="text-sm font-bold text-slate-900">管理端 / 用户端 API 密钥颁发</h3>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="输入密钥用途（如：飞书知识机器人）"
              className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs outline-none focus:border-blue-500"
            />
            <select
              value={newKeyRole}
              onChange={(e) => setNewKeyRole(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs"
            >
              <option value="member">用户端 (普通成员)</option>
              <option value="tenant_admin">管理端 (租户管理员)</option>
            </select>
            <button
              type="button"
              onClick={handleCreateKey}
              className="cursor-pointer rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              生成密钥
            </button>
          </div>
          <div className="mt-3 space-y-2">
            {overview.api_keys.map((k) => (
              <div
                key={k.key}
                className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-800">{k.name}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-500">{k.key}</div>
                </div>
                <div className="text-right">
                  <span className="rounded bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                    {k.role === 'tenant_admin' ? '管理端' : '用户端'}
                  </span>
                  <div className="mt-0.5 text-[10px] text-slate-400">{k.created_at}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">HS256 JWT Bearer 令牌签发与验签</span>
              <button
                type="button"
                onClick={handleIssueJwt}
                className="cursor-pointer rounded-lg bg-slate-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-slate-700"
              >
                签发 JWT
              </button>
            </div>
            {issuedJwt && (
              <div className="mt-2 rounded-xl bg-slate-900 p-3 font-mono text-[11px] text-emerald-300">
                <div className="break-all text-slate-200">Bearer {issuedJwt.access_token}</div>
                <div className="mt-1.5 text-[10px] text-cyan-300">
                  Claims: {JSON.stringify(issuedJwt.claims)}
                </div>
                {onMountJwt && (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onMountJwt(activeJwt === issuedJwt.access_token ? null : issuedJwt.access_token)}
                      className={`cursor-pointer rounded-lg px-2.5 py-1 font-sans text-[11px] font-semibold transition ${
                        activeJwt === issuedJwt.access_token
                          ? 'bg-rose-500/90 text-white hover:bg-rose-600'
                          : 'bg-emerald-600 text-white hover:bg-emerald-500'
                      }`}
                    >
                      {activeJwt === issuedJwt.access_token ? '卸载会话 JWT 凭证' : '挂载为当前会话凭证'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Third-party integration */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="flex items-center gap-2">
            <PlugsConnected size={18} weight="duotone" className="text-cyan-600" />
            <h3 className="text-sm font-bold text-slate-900">第三方系统对接（OpenAI 兼容接口 & Webhook）</h3>
          </div>

          <div className="mt-3 rounded-xl bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
            <div className="mb-1 flex items-center gap-1.5 text-cyan-400">
              <Code size={13} /> POST /v1/chat/completions（标准 OpenAI 协议直连）
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap">{`curl -X POST http://127.0.0.1:8000/v1/chat/completions \\
  -H "X-Tenant-Id: ${overview.tenant_id}" \\
  -H "Authorization: Bearer ${overview.api_keys[0]?.key || 'sk-demo'}" \\
  -d '{"model":"auto-tiered-router","messages":[{"role":"user","content":"API网关如何限流？"}]}'`}</pre>
          </div>

          <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold text-slate-700">飞书 / 钉钉 / 企微 Webhook 推送测试</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                value={whChannel}
                onChange={(e) => setWhChannel(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                value={whMsg}
                onChange={(e) => setWhMsg(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={handleTestWebhook}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
            >
              <PaperPlaneTilt size={13} /> 发送测试回调
            </button>
            <div className="max-h-28 space-y-1.5 overflow-y-auto pt-1">
              {overview.webhooks.slice(0, 4).map((w) => (
                <div key={w.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 truncate text-slate-700">
                    <CheckCircle size={13} className="shrink-0 text-emerald-600" />
                    <strong>{w.channel}</strong> · {w.payload_preview}
                  </span>
                  <span className="ml-2 shrink-0 tabular-nums text-slate-400">
                    {w.latency_ms}ms · {w.timestamp}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
