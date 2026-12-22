import React, { useEffect, useState } from 'react';
import { Brain, CheckCircle, Cpu, Lightning, Play, PlugsConnected } from '@phosphor-icons/react';
import { apiRequest } from '../api';
import type { BootstrapData } from '../types';

interface ModelsViewProps {
  bootstrap: BootstrapData;
  tenantId: string;
  role: string;
  initialTab?: string;
  onActivity: () => void;
  onError: (msg: string) => void;
}

export const ModelsView: React.FC<ModelsViewProps> = ({
  bootstrap,
  tenantId,
  role,
  initialTab = 'router',
  onActivity,
  onError,
}) => {
  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // 1. Router Tester
  const [routeQuery, setRouteQuery] = useState('请分析12月14日检索延迟毛刺的根因，并对比纯向量和图谱召回的策略利弊');
  const [routeRes, setRouteRes] = useState<{
    model: { name: string; tier: string; scope: string; cost_per_1k_tokens: number };
    complexity_score: number;
    reason: string;
    cloud_mode: string;
    private_enforced: boolean;
  } | null>(null);

  // External LLM optional config
  const [extEnabled, setExtEnabled] = useState(bootstrap.external_llm_config.enabled);
  const [extUrl, setExtUrl] = useState(bootstrap.external_llm_config.base_url);
  const [extModel, setExtModel] = useState(bootstrap.external_llm_config.model_name);
  const [extKey, setExtKey] = useState('');
  const [extSaved, setExtSaved] = useState(false);

  // 2. Embedding Tester
  const [embA, setEmbA] = useState('API网关通过分布式令牌桶实现多租户限流保护');
  const [embB, setEmbB] = useState('租户请求超过每分钟 RPM 配额后网关触发 429 限流');
  const [embRes, setEmbRes] = useState<{
    similarity: number;
    vector_a_preview: number[];
    vector_b_preview: number[];
  } | null>(null);

  // 3. Extraction LLM Tester
  const [extTitle, setExtTitle] = useState('混合云模型灾备切换规范');
  const [extText, setExtText] = useState(
    '当公有云「DeepSeek-V3」推理集群出现超时告警时，「模型路由网关」自动触发灾备策略，将流量平滑切换至私有云「Qwen2.5-72B-Private」并同步上报「可观测Trace」与「钉钉告警机器人」。'
  );
  const [extractRes, setExtractRes] = useState<{
    model_used: string;
    entities: Array<{ id: string; type: string; is_new: boolean }>;
    edges: Array<{ source: string; target: string; relation: string }>;
    community_summary: string;
    committed?: boolean;
  } | null>(null);

  const handleTestRouter = async () => {
    try {
      const res = await apiRequest<NonNullable<typeof routeRes>>('/api/model/route-test', {
        method: 'POST',
        tenantId,
        role,
        body: { query: routeQuery, scenario: '知识问答' },
      });
      setRouteRes(res);
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleSaveExternal = async () => {
    try {
      await apiRequest('/api/model/external-config', {
        method: 'POST',
        tenantId,
        role,
        body: { enabled: extEnabled, base_url: extUrl, api_key: extKey, model_name: extModel },
      });
      setExtSaved(true);
      onActivity();
      setTimeout(() => setExtSaved(false), 2500);
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleTestEmbed = async () => {
    try {
      const res = await apiRequest<NonNullable<typeof embRes>>('/api/model/embed-test', {
        method: 'POST',
        tenantId,
        role,
        body: { text_a: embA, text_b: embB },
      });
      setEmbRes(res);
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleTestExtract = async (commit: boolean) => {
    try {
      const res = await apiRequest<NonNullable<typeof extractRes>>('/api/model/extract-test', {
        method: 'POST',
        tenantId,
        role,
        body: { title: extTitle, text: extText, commit_to_graph: commit },
      });
      setExtractRes(res);
      if (commit) onActivity();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-orange-200/80 bg-[#FFF9F4] px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'router', label: '对话 LLM · 分层路由', icon: Brain },
            { id: 'embedding', label: '嵌入模型 (Embedding)', icon: Cpu },
            { id: 'extract', label: '抽取 LLM · 构图/摘要', icon: Lightning },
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
                    ? 'bg-orange-600 text-white shadow-xs'
                    : 'text-orange-950/80 hover:bg-orange-100/70'
                }`}
              >
                <Icon size={16} weight={active ? 'fill' : 'duotone'} />
                {item.label}
              </button>
            );
          })}
        </div>
        <span className="text-xs font-medium text-orange-800">
          当前云边界：{bootstrap.cloud_modes[bootstrap.cloud_mode]?.name}
        </span>
      </div>

      {/* TAB 1: 对话 LLM · 分层路由 */}
      {tab === 'router' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {bootstrap.model_catalog.chat_models.map((m) => (
              <div key={m.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <span className="rounded bg-orange-50 px-2 py-0.5 text-[11px] font-bold text-orange-800">
                    {m.tier}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      m.scope === 'private' ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'
                    }`}
                  >
                    {m.scope === 'private' ? '私有部署' : '公有云'}
                  </span>
                </div>
                <div className="mt-2 text-sm font-bold text-slate-900">{m.name}</div>
                <div className="mt-1 flex items-center justify-between text-xs tabular-nums text-slate-500">
                  <span>延迟 ~{m.avg_latency_ms}ms</span>
                  <span>¥{m.cost_per_1k_tokens}/1K tok</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1">
                  {m.use_cases.map((u) => (
                    <span key={u} className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                      {u}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-7">
              <h3 className="text-sm font-bold text-slate-900">实时分层路由模拟器</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                输入不同复杂度的问题，观察路由器如何结合复杂度评分、租户敏感级、云模式与降级开关选择最优对话 LLM。
              </p>
              <div className="mt-3 flex gap-2">
                <input
                  value={routeQuery}
                  onChange={(e) => setRouteQuery(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-xs outline-none focus:border-orange-500"
                />
                <button
                  type="button"
                  onClick={handleTestRouter}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700"
                >
                  <Play size={13} weight="fill" /> 模拟路由
                </button>
              </div>
              {routeRes && (
                <div className="mt-3 rounded-xl border border-orange-200 bg-orange-50/50 p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-orange-950">
                      命中模型：{routeRes.model.name}（{routeRes.model.tier}）
                    </span>
                    <span className="tabular-nums text-orange-800">
                      复杂度评分：{routeRes.complexity_score} / 5
                    </span>
                  </div>
                  <div className="mt-1.5 text-slate-700">{routeRes.reason}</div>
                </div>
              )}
            </div>

            {/* Optional live OpenAI-compatible provider */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <PlugsConnected size={16} className="text-orange-600" />
                  可选接入真实外部大模型 API
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={extEnabled}
                    onChange={(e) => setExtEnabled(e.target.checked)}
                    className="accent-orange-600"
                  />
                  启用外接
                </label>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                默认使用内置零依赖本地合成引擎；如需调用真实 OpenAI / DeepSeek / 通义千问接口，填写后即可生效。
              </p>
              <div className="mt-3 space-y-2 text-xs">
                <input
                  value={extUrl}
                  onChange={(e) => setExtUrl(e.target.value)}
                  placeholder="Base URL (e.g. https://api.deepseek.com/v1)"
                  className="w-full rounded-xl border border-slate-300 px-3 py-1.5"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={extModel}
                    onChange={(e) => setExtModel(e.target.value)}
                    placeholder="Model Name"
                    className="rounded-xl border border-slate-300 px-3 py-1.5"
                  />
                  <input
                    type="password"
                    value={extKey}
                    onChange={(e) => setExtKey(e.target.value)}
                    placeholder="API Key (sk-...)"
                    className="rounded-xl border border-slate-300 px-3 py-1.5"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSaveExternal}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-slate-900 py-2 font-semibold text-white hover:bg-slate-700"
                >
                  {extSaved ? (
                    <>
                      <CheckCircle size={14} weight="fill" className="text-emerald-400" /> 已保存配置
                    </>
                  ) : (
                    '保存外部模型配置'
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 嵌入模型 */}
      {tab === 'embedding' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {bootstrap.model_catalog.embedding_model.name} · 语义向量化与相似度测算
              </h3>
              <p className="text-xs text-slate-500">
                维度：{bootstrap.model_catalog.embedding_model.dimension}D · 最大长度{' '}
                {bootstrap.model_catalog.embedding_model.max_tokens} tokens ·{' '}
                {bootstrap.model_catalog.embedding_model.languages}
              </p>
            </div>
            <button
              type="button"
              onClick={handleTestEmbed}
              className="cursor-pointer rounded-xl bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700"
            >
              计算余弦相似度
            </button>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label htmlFor="emb-a" className="block text-xs font-semibold text-slate-700">
                文本片段 A
              </label>
              <textarea
                id="emb-a"
                rows={3}
                value={embA}
                onChange={(e) => setEmbA(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-xs"
              />
            </div>
            <div>
              <label htmlFor="emb-b" className="block text-xs font-semibold text-slate-700">
                文本片段 B
              </label>
              <textarea
                id="emb-b"
                rows={3}
                value={embB}
                onChange={(e) => setEmbB(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-xs"
              />
            </div>
          </div>

          {embRes && (
            <div className="mt-4 rounded-xl border border-orange-200 bg-orange-50/40 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">Cosine Similarity 语义余弦相似度</span>
                <span className="text-xl font-bold tabular-nums text-orange-700">
                  {(embRes.similarity * 100).toFixed(2)}% ({embRes.similarity.toFixed(4)})
                </span>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 font-mono text-[11px] text-slate-600 md:grid-cols-2">
                <div className="rounded-lg bg-white p-2.5 ring-1 ring-slate-200">
                  <div className="mb-1 text-slate-400">
                    Vector A [0..{Math.max(0, embRes.vector_a_preview.length - 1)} / {bootstrap.model_catalog.embedding_model.dimension}D]
                  </div>
                  [{embRes.vector_a_preview.join(', ')}]
                </div>
                <div className="rounded-lg bg-white p-2.5 ring-1 ring-slate-200">
                  <div className="mb-1 text-slate-400">
                    Vector B [0..{Math.max(0, embRes.vector_b_preview.length - 1)} / {bootstrap.model_catalog.embedding_model.dimension}D]
                  </div>
                  [{embRes.vector_b_preview.join(', ')}]
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: 抽取 LLM · 构图/摘要 */}
      {tab === 'extract' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-6">
            <h3 className="text-sm font-bold text-slate-900">
              {bootstrap.model_catalog.extraction_model.name} · 在线实体关系抽取与社区摘要
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              输入业务规范或故障记录，实时抽取命名实体、关系三元组与社区摘要，并支持一键写入当前租户知识图谱。
            </p>
            <div className="mt-3 space-y-3">
              <input
                value={extTitle}
                onChange={(e) => setExtTitle(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <textarea
                rows={5}
                value={extText}
                onChange={(e) => setExtText(e.target.value)}
                className="w-full rounded-xl border border-slate-300 p-3 text-xs leading-relaxed"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleTestExtract(false)}
                  className="flex-1 cursor-pointer rounded-xl bg-orange-600 py-2.5 text-xs font-semibold text-white hover:bg-orange-700"
                >
                  仅预览抽取结果
                </button>
                <button
                  type="button"
                  onClick={() => handleTestExtract(true)}
                  className="flex-1 cursor-pointer rounded-xl bg-blue-600 py-2.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  抽取并写入租户图谱
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-6">
            <h3 className="text-sm font-bold text-slate-900">结构化抽取输出 (NER / RE / Summary)</h3>
            {extractRes ? (
              <div className="mt-3 space-y-3 text-xs">
                {extractRes.committed && (
                  <div className="rounded-xl bg-emerald-50 px-3 py-2 font-semibold text-emerald-700">
                    已写入当前租户图存储！前往「作业平台 → 图谱平台」即可看到新增节点与关系。
                  </div>
                )}
                <div>
                  <div className="mb-1.5 font-semibold text-slate-700">
                    抽取实体 ({extractRes.entities.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {extractRes.entities.map((e) => (
                      <span
                        key={e.id}
                        className="rounded-lg bg-orange-50 px-2.5 py-1 font-medium text-orange-900 ring-1 ring-orange-200"
                      >
                        {e.id} <span className="text-[10px] text-orange-600">· {e.type}</span>
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 font-semibold text-slate-700">
                    关系三元组 ({extractRes.edges.length})
                  </div>
                  <div className="space-y-1.5">
                    {extractRes.edges.map((ed, i) => (
                      <div key={i} className="rounded-lg bg-slate-50 px-3 py-2 text-slate-700">
                        <strong>{ed.source}</strong> —<span className="text-orange-700">{ed.relation}</span>→{' '}
                        <strong>{ed.target}</strong>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="font-semibold text-slate-800">生成的社区摘要</div>
                  <p className="mt-1 leading-relaxed text-slate-600">{extractRes.community_summary}</p>
                </div>
              </div>
            ) : (
              <div className="mt-8 text-center text-xs text-slate-400">
                点击左侧按钮体验抽取 LLM 的实体、关系与社区摘要结构化产出
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
