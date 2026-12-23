import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChatCircleDots,
  Check,
  Clock,
  Copy,
  GitBranch,
  Lightning,
  MagnifyingGlass,
  PaperPlaneTilt,
  Pulse,
  Sparkle,
  WarningCircle,
} from '@phosphor-icons/react';
import { apiRequest, getAuthHeaders } from '../api';
import { GraphCanvas } from '../components/GraphCanvas';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import type { BootstrapData, GraphEdge, GraphNode, QAResponse, RetrievalResponse } from '../types';

interface ScenariosViewProps {
  bootstrap: BootstrapData;
  tenantId: string;
  role: string;
  initialTab?: string;
  onActivity: () => void;
  onError: (msg: string) => void;
}

const SAMPLE_QUESTIONS: Record<string, string[]> = {
  'tenant-star': [
    '检索引擎如何结合向量召回与图谱召回？融合精排效果如何？',
    'API网关是如何实现租户路由、三角色鉴权和突发限流的？',
    '12月14日检索延迟毛刺的根因是什么，与异步任务和图存储有何关系？',
  ],
  'tenant-fin': [
    '触发 AML 红色预警后风控审核员需要怎么排查资金链路并上报？',
    '金融授信审批 AI 问答对私有云部署和模型路由有哪些强制要求？',
  ],
  'tenant-mfg': [
    '五轴CNC报 ERR-E402 主轴过热告警怎么排查，磨损需要换什么型号备件？',
  ],
};

export const ScenariosView: React.FC<ScenariosViewProps> = ({
  bootstrap,
  tenantId,
  role,
  initialTab = 'qa',
  onActivity,
  onError,
}) => {
  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // 1. Knowledge QA State
  const [qaInput, setQaInput] = useState(SAMPLE_QUESTIONS[tenantId]?.[0] || '');
  const [qaLoading, setQaLoading] = useState(false);
  const [qaResult, setQaResult] = useState<QAResponse | null>(null);
  const [qaStreaming, setQaStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      onError('剪贴板写入失败，请手动选中复制');
    }
  };

  // 2. Multi-turn Chat State
  const [chatHistory, setChatHistory] = useState<
    Array<{ role: 'user' | 'assistant'; content: string; meta?: QAResponse }>
  >([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  // 3. Document Retrieval State
  const [searchQuery, setSearchQuery] = useState('');
  const [vecWeight, setVecWeight] = useState(0.55);
  const [searchRes, setSearchRes] = useState<RetrievalResponse | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);

  // 4. Graph Relation Query State
  const [graphNodes, setGraphNodes] = useState<GraphNode[]>([]);
  const [graphEdges, setGraphEdges] = useState<GraphEdge[]>([]);
  const [relSource, setRelSource] = useState('');
  const [relTarget, setRelTarget] = useState('');
  const [relResult, setRelResult] = useState<{
    resolved_source: string;
    resolved_target: string | null;
    paths: GraphEdge[][];
    highlight_nodes: string[];
    highlight_edges: GraphEdge[];
  } | null>(null);

  // 5. Ops Assist State
  const [opsFocus, setOpsFocus] = useState('综合运营周报');
  const [opsReport, setOpsReport] = useState<{
    generated_at: string;
    budget_pct: number;
    report_markdown: string;
    routing: { model: { name: string; tier: string } };
    metrics: {
      daily_queries: number;
      cache_hit_rate: number;
      avg_latency_ms: number;
      hot_topics: Array<{ topic: string; count: number; trend: string }>;
      knowledge_gaps: Array<{ question: string; miss_count: number; suggested_owner: string }>;
    };
  } | null>(null);
  const [opsLoading, setOpsLoading] = useState(false);

  // Reset tenant-scoped defaults when tenant changes
  useEffect(() => {
    const firstQ = SAMPLE_QUESTIONS[tenantId]?.[0] || '';
    setQaInput(firstQ);
    setSearchQuery(firstQ);
    setQaResult(null);
    setChatHistory([]);
    setSearchRes(null);
    setRelResult(null);
    setOpsReport(null);

    apiRequest<{ nodes: GraphNode[]; edges: GraphEdge[] }>('/api/workbench/graph', {
      tenantId,
      role,
    })
      .then((g) => {
        setGraphNodes(g.nodes);
        setGraphEdges(g.edges);
        if (g.nodes.length >= 2) {
          setRelSource(g.nodes[0].id);
          setRelTarget(g.nodes[Math.min(5, g.nodes.length - 1)].id);
        }
      })
      .catch(() => {});
  }, [tenantId, role]);

  const handleRunQA = async (qOverride?: string) => {
    const q = (qOverride ?? qaInput).trim();
    if (!q) return;
    setQaLoading(true);
    setQaStreaming(true);
    try {
      const res = await fetch('/api/app/qa/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(tenantId, role),
        },
        body: JSON.stringify({ query: q, scenario: '知识问答' }),
      });
      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `请求失败 (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let assembledAnswer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const evt of events) {
          const lines = evt.split('\n');
          let eventType = '';
          let dataRaw = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventType = line.slice(6).trim();
            else if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
          }
          if (!dataRaw) continue;
          const payload = JSON.parse(dataRaw);
          if (eventType === 'meta') {
            assembledAnswer = '';
            setQaResult({ ...payload, answer: '' } as QAResponse);
            setQaLoading(false);
          } else if (eventType === 'delta') {
            assembledAnswer += payload.text || '';
            setQaResult((prev) => (prev ? { ...prev, answer: assembledAnswer } : prev));
          } else if (eventType === 'done') {
            setQaStreaming(false);
            onActivity();
          }
        }
      }
      setQaStreaming(false);
      onActivity();
    } catch (err) {
      onError((err as Error).message);
      setQaStreaming(false);
    } finally {
      setQaLoading(false);
    }
  };

  const handleSendChat = async () => {
    const q = chatInput.trim();
    if (!q) return;
    const nextHist = [...chatHistory, { role: 'user' as const, content: q }];
    setChatHistory(nextHist);
    setChatInput('');
    setChatLoading(true);
    try {
      const res = await apiRequest<QAResponse>('/api/app/qa', {
        method: 'POST',
        tenantId,
        role,
        body: {
          query: q,
          history: chatHistory.map((m) => ({ role: m.role, content: m.content })),
          scenario: '多轮对话',
        },
      });
      setChatHistory([...nextHist, { role: 'assistant', content: res.answer, meta: res }]);
      onActivity();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setChatLoading(false);
    }
  };

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;
    setSearchLoading(true);
    try {
      const res = await apiRequest<RetrievalResponse>('/api/app/search', {
        method: 'POST',
        tenantId,
        role,
        body: {
          query: searchQuery,
          top_k: 4,
          vector_weight: vecWeight,
          graph_weight: Number((1 - vecWeight).toFixed(2)),
        },
      });
      setSearchRes(res);
      onActivity();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSearchLoading(false);
    }
  };

  const handleGraphQuery = async () => {
    if (!relSource.trim()) return;
    try {
      const res = await apiRequest<typeof relResult>('/api/app/graph-query', {
        method: 'POST',
        tenantId,
        role,
        body: { source: relSource, target: relTarget },
      });
      setRelResult(res);
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleRunOps = async (focusOverride?: string) => {
    const focus = focusOverride ?? opsFocus;
    setOpsLoading(true);
    try {
      const res = await apiRequest<typeof opsReport>('/api/app/ops-assist', {
        method: 'POST',
        tenantId,
        role,
        body: { focus },
      });
      setOpsReport(res);
      onActivity();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setOpsLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation tabs for 5 Application Scenarios */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'qa', label: '知识问答', icon: Sparkle },
            { id: 'chat', label: '多轮对话', icon: ChatCircleDots },
            { id: 'search', label: '文档检索', icon: MagnifyingGlass },
            { id: 'graph', label: '关系查询', icon: GitBranch },
            { id: 'ops', label: '辅助运营', icon: Pulse },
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
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="rounded-md bg-blue-50 px-2 py-1 font-medium text-blue-700">
            隔离租户：{bootstrap.active_tenant.name}
          </span>
          {!bootstrap.feature_flags.enable_graph_recall?.enabled && (
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 font-medium text-amber-700">
              <WarningCircle size={13} /> 图谱召回已降级
            </span>
          )}
        </div>
      </div>

      {/* TAB 1: 知识问答 */}
      {tab === 'qa' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <label htmlFor="qa-input" className="block text-sm font-semibold text-slate-800">
                企业知识问答（向量召回 + 图谱召回 + 融合精排 + 模型分层路由）
              </label>
              <div className="mt-2.5 flex gap-2">
                <input
                  id="qa-input"
                  value={qaInput}
                  onChange={(e) => setQaInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleRunQA()}
                  placeholder="输入业务、架构、风控或设备运维问题..."
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                />
                <button
                  type="button"
                  disabled={qaLoading}
                  onClick={() => handleRunQA()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
                >
                  <PaperPlaneTilt size={16} weight="fill" />
                  {qaLoading ? '检索生成中...' : '发送提问'}
                </button>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500">示例提问：</span>
                {(SAMPLE_QUESTIONS[tenantId] || []).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      setQaInput(q);
                      handleRunQA(q);
                    }}
                    className="cursor-pointer rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            {qaResult ? (
              <div className="space-y-4">
                {/* Answer Card */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-800 ring-1 ring-orange-200">
                        {qaResult.routing.model.name} · {qaResult.routing.model.tier}
                      </span>
                      {qaResult.cache_hit ? (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                          <Lightning size={13} weight="fill" /> 语义缓存命中 (0 Token)
                        </span>
                      ) : (
                        <span className="rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">
                          {qaResult.flags_applied.graph_recall ? '向量+图谱混合召回' : '降级纯向量召回'}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 text-xs tabular-nums text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={13} /> {qaResult.total_ms} ms
                      </span>
                      <span>¥{qaResult.cost_cny.toFixed(4)}</span>
                      <span className="font-mono text-slate-400">{qaResult.trace_id}</span>
                      <button
                        type="button"
                        onClick={() => handleCopy('qa', qaResult.answer)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                      >
                        {copiedId === 'qa' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                        {copiedId === 'qa' ? '已复制' : '复制'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <MarkdownRenderer content={qaResult.answer} />
                    {qaStreaming && (
                      <span className="ml-1 inline-block h-4 w-1.5 animate-pulse bg-blue-600 align-middle" />
                    )}
                  </div>

                  <div className="mt-4 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">分层路由决策依据：</span>
                    {qaResult.routing.reason}
                  </div>
                </div>

                {/* Hit Subgraph Visualization */}
                {qaResult.subgraph.nodes.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <div className="mb-2.5 flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-800">本次问答命中的 2-Hop 知识子图</h3>
                      <span className="text-xs text-slate-500">点击节点查看实体摘要</span>
                    </div>
                    <GraphCanvas
                      nodes={qaResult.subgraph.nodes}
                      edges={qaResult.subgraph.edges}
                      highlightNodes={qaResult.subgraph.nodes.filter((n) => n.is_seed).map((n) => n.id)}
                      height={270}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center">
                <Sparkle size={28} weight="duotone" className="mx-auto text-blue-500" />
                <div className="mt-2 text-sm font-semibold text-slate-700">点击上方示例问题或输入问题发起 GraphRAG 问答</div>
                <div className="mt-1 text-xs text-slate-500">
                  连续两次提交相同问题可验证「管控平台 → 租户级语义缓存命中」0 Token 秒级响应
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Citations & Live Trace Waterfall */}
          <div className="space-y-4 lg:col-span-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center gap-1.5 text-sm font-bold text-slate-800">
                <BookOpen size={16} weight="duotone" className="text-blue-600" />
                融合精排引用溯源 ({qaResult?.citations.length ?? 0})
              </div>
              {qaResult?.citations.length ? (
                <div className="space-y-2.5">
                  {qaResult.citations.map((c) => (
                    <div key={c.chunk_id} className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-blue-700">
                          [{c.index}] {c.doc_title}
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-slate-600">{c.content}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                        <span className="rounded bg-white px-1.5 py-0.5 text-slate-600 ring-1 ring-slate-200">
                          向量 {c.vector_score.toFixed(2)}
                        </span>
                        <span className="rounded bg-white px-1.5 py-0.5 text-indigo-700 ring-1 ring-indigo-200">
                          BM25 {(c.bm25_score ?? 0).toFixed(2)}
                        </span>
                        <span className="rounded bg-white px-1.5 py-0.5 text-cyan-700 ring-1 ring-cyan-200">
                          图谱 {c.graph_score.toFixed(2)}
                        </span>
                        <span className="rounded bg-blue-600 px-1.5 py-0.5 font-semibold text-white">
                          精排 {c.final_score.toFixed(2)}
                        </span>
                        <span className="text-slate-500">{c.source_tag}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-400">发起提问后展示向量得分、图谱得分与融合精排依据</div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-800">本次全链路 Trace</span>
                {qaResult && (
                  <span className="font-mono text-xs text-slate-400">{qaResult.total_ms} ms</span>
                )}
              </div>
              {qaResult?.spans ? (
                <div className="space-y-2">
                  {qaResult.spans.map((sp, i) => {
                    const pct = Math.max(6, Math.round((sp.duration_ms / Math.max(1, qaResult.total_ms)) * 100));
                    return (
                      <div key={i} className="text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-slate-700">{sp.name}</span>
                          <span className="tabular-nums text-slate-500">{sp.duration_ms}ms</span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${
                              sp.status === 'hit'
                                ? 'bg-emerald-500'
                                : sp.status === 'degraded'
                                ? 'bg-amber-400'
                                : 'bg-blue-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">{sp.detail}</div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-slate-400">等待调用以记录网关 → 缓存 → 检索 → 模型各阶段耗时</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 多轮对话 */}
      {tab === 'chat' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">多轮上下文记忆对话</h3>
              <p className="text-xs text-slate-500">
                支持自动结合上轮上下文改写追问意图（例如先问“API网关限流”，再追问“怎么降级？”）
              </p>
            </div>
            <button
              type="button"
              onClick={() => setChatHistory([])}
              className="cursor-pointer rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              清空会话
            </button>
          </div>

          <div className="mb-4 max-h-[420px] space-y-3 overflow-y-auto pr-1">
            {chatHistory.length === 0 ? (
              <div className="rounded-xl bg-slate-50 p-6 text-center text-xs text-slate-500">
                试试第一轮问：「API网关是如何限流的？」，第二轮直接追问：「超限了怎么降级处理？」
              </div>
            ) : (
              chatHistory.map((m, idx) => (
                <div
                  key={idx}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    <MarkdownRenderer content={m.content} inverted={m.role === 'user'} />
                    {m.meta && (
                      <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-200/80 pt-2 text-[11px] text-slate-500">
                        <span>模型：{m.meta.routing.model.name}</span>
                        <span>·</span>
                        <span>耗时：{m.meta.total_ms}ms</span>
                        {m.meta.rewritten && (
                          <span className="rounded bg-blue-100 px-1.5 text-blue-700">已上下文改写</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="flex gap-2">
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSendChat()}
              placeholder="输入多轮对话内容..."
              className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
            <button
              type="button"
              disabled={chatLoading}
              onClick={handleSendChat}
              className="cursor-pointer rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {chatLoading ? '思考中...' : '发送'}
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: 文档检索 */}
      {tab === 'search' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[260px] flex-1">
                <label htmlFor="doc-search-input" className="block text-xs font-semibold text-slate-700">
                  语义与图谱混合文档检索
                </label>
                <input
                  id="doc-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm outline-none focus:border-blue-500"
                />
              </div>
              <div className="w-56">
                <div className="flex justify-between text-xs text-slate-600">
                  <span>向量权重 {Math.round(vecWeight * 100)}%</span>
                  <span>图谱权重 {Math.round((1 - vecWeight) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.9}
                  step={0.05}
                  value={vecWeight}
                  onChange={(e) => setVecWeight(parseFloat(e.target.value))}
                  className="mt-2 w-full accent-blue-600"
                />
              </div>
              <button
                type="button"
                disabled={searchLoading}
                onClick={handleSearch}
                className="cursor-pointer rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                {searchLoading ? '检索中...' : '执行三路对比检索'}
              </button>
            </div>
          </div>

          {searchRes && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* Vector Recall */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-800">1. 向量 + BM25 召回 (LSA)</span>
                  <span className="text-xs tabular-nums text-slate-500">{searchRes.timings_ms.vector}ms</span>
                </div>
                <div className="space-y-2.5">
                  {searchRes.vector_results.map((r) => (
                    <div key={r.chunk_id} className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
                      <div className="flex justify-between font-semibold text-slate-800">
                        <span className="truncate">{r.doc_title}</span>
                        <span className="ml-2 tabular-nums text-blue-600">{r.vector_score.toFixed(2)}</span>
                      </div>
                      <p className="mt-1 line-clamp-3 text-slate-600">{r.content}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Graph Recall */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-800">2. 图谱召回 (2-Hop + 社区)</span>
                  <span className="text-xs tabular-nums text-slate-500">
                    {searchRes.flags_applied.graph_recall ? `${searchRes.timings_ms.graph}ms` : '已降级'}
                  </span>
                </div>
                {searchRes.graph_results.length > 0 ? (
                  <div className="space-y-2.5">
                    {searchRes.graph_results.map((r) => (
                      <div key={r.chunk_id} className="rounded-xl border border-cyan-100 bg-cyan-50/40 p-3 text-xs">
                        <div className="flex justify-between font-semibold text-slate-800">
                          <span className="truncate">{r.doc_title}</span>
                          <span className="ml-2 tabular-nums text-cyan-700">{r.graph_score.toFixed(2)}</span>
                        </div>
                        <p className="mt-1 line-clamp-3 text-slate-600">{r.content}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl bg-amber-50 p-4 text-xs text-amber-800">
                    当前图谱召回未命中或已被降级开关关闭
                  </div>
                )}
              </div>

              {/* Fusion Rerank */}
              <div className="rounded-2xl border border-blue-200 bg-blue-50/30 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-bold text-blue-900">3. 融合精排 (RRF + Rerank)</span>
                  <span className="text-xs tabular-nums text-blue-700">{searchRes.timings_ms.rerank}ms</span>
                </div>
                <div className="space-y-2.5">
                  {searchRes.fused_results.map((r, i) => (
                    <div key={r.chunk_id} className="rounded-xl border border-blue-200/80 bg-white p-3 text-xs">
                      <div className="flex items-center justify-between font-semibold text-slate-900">
                        <span className="truncate">
                          #{i + 1} {r.doc_title}
                        </span>
                        <span className="ml-2 rounded bg-blue-600 px-1.5 py-0.5 tabular-nums text-white">
                          {r.final_score.toFixed(2)}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-3 text-slate-600">{r.content}</p>
                      <div className="mt-1.5 text-[11px] text-slate-500">{r.source_tag}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: 关系查询 */}
      {tab === 'graph' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[200px] flex-1">
                <label htmlFor="rel-src" className="block text-xs font-semibold text-slate-700">
                  起点实体
                </label>
                <select
                  id="rel-src"
                  value={relSource}
                  onChange={(e) => setRelSource(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {graphNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.id} ({n.type})
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-[200px] flex-1">
                <label htmlFor="rel-tgt" className="block text-xs font-semibold text-slate-700">
                  终点实体（留空则查询 2-Hop 邻域）
                </label>
                <select
                  id="rel-tgt"
                  value={relTarget}
                  onChange={(e) => setRelTarget(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">— 查询 2-Hop 全部邻域 —</option>
                  {graphNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.id} ({n.type})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={handleGraphQuery}
                className="cursor-pointer rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                多跳路径穿透查询
              </button>
            </div>

            {relResult && (
              <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50/50 p-3.5 text-xs">
                <div className="font-semibold text-blue-900">
                  查询结果：{relResult.resolved_source}
                  {relResult.resolved_target ? ` → ${relResult.resolved_target}` : ' · 2-Hop 邻域子图'}
                </div>
                {relResult.paths.length > 0 ? (
                  <div className="mt-2 space-y-1.5">
                    {relResult.paths.map((path, idx) => (
                      <div key={idx} className="flex flex-wrap items-center gap-1.5 text-slate-700">
                        <span className="rounded bg-blue-600 px-1.5 py-0.5 font-semibold text-white">
                          路径 {idx + 1}
                        </span>
                        {path.map((e, ei) => (
                          <span key={ei} className="inline-flex items-center gap-1">
                            <span className="rounded bg-white px-2 py-0.5 font-medium ring-1 ring-slate-200">
                              {e.source}
                            </span>
                            <ArrowRight size={12} className="text-blue-500" />
                            <span className="text-blue-700">{e.relation}</span>
                            <ArrowRight size={12} className="text-blue-500" />
                            {ei === path.length - 1 && (
                              <span className="rounded bg-white px-2 py-0.5 font-medium ring-1 ring-slate-200">
                                {e.target}
                              </span>
                            )}
                          </span>
                        ))}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="mt-1 text-slate-600">
                    已高亮展示 {relResult.highlight_nodes.length} 个关联实体与 {relResult.highlight_edges.length} 条关系边。
                  </div>
                )}
              </div>
            )}
          </div>

          <GraphCanvas
            nodes={graphNodes}
            edges={graphEdges}
            highlightNodes={relResult?.highlight_nodes}
            highlightEdges={relResult?.highlight_edges}
            height={400}
          />
        </div>
      )}

      {/* TAB 5: 辅助运营 */}
      {tab === 'ops' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5">
            <div>
              <h3 className="text-sm font-bold text-slate-900">AI 辅助运营分析工作台</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                自动汇聚本租户调用趋势、语义缓存命中率、预算消耗与知识盲区，一键生成可落地的运营治理周报。
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {['综合运营周报', '知识盲区补全清单', '成本优化诊断报告'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={opsLoading}
                  onClick={() => {
                    setOpsFocus(preset);
                    handleRunOps(preset);
                  }}
                  className={`cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold transition ${
                    opsFocus === preset && opsReport
                      ? 'bg-blue-600 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300 hover:bg-blue-50'
                  }`}
                >
                  生成「{preset}」
                </button>
              ))}
            </div>
          </div>

          {opsReport ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-7">
                <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-3">
                  <span className="text-sm font-bold text-slate-900">{opsFocus}</span>
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-orange-50 px-2.5 py-1 text-xs font-medium text-orange-800">
                      {opsReport.routing.model.name} · {opsReport.generated_at}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy('ops', opsReport.report_markdown)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                    >
                      {copiedId === 'ops' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                      {copiedId === 'ops' ? '已复制' : '复制'}
                    </button>
                  </div>
                </div>
                <MarkdownRenderer content={opsReport.report_markdown} />
              </div>

              <div className="space-y-4 lg:col-span-5">
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <div className="mb-2.5 text-sm font-bold text-slate-800">高频咨询热点 Top</div>
                  <div className="space-y-2">
                    {opsReport.metrics.hot_topics.map((h) => (
                      <div key={h.topic} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs">
                        <span className="font-medium text-slate-800">{h.topic}</span>
                        <span className="tabular-nums text-slate-600">
                          {h.count} 次 <strong className="text-emerald-600">{h.trend}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
                  <div className="mb-2.5 text-sm font-bold text-amber-950">识别到的知识盲区（待补充）</div>
                  <div className="space-y-2">
                    {opsReport.metrics.knowledge_gaps.map((g) => (
                      <div key={g.question} className="rounded-xl border border-amber-200/80 bg-white p-3 text-xs">
                        <div className="font-semibold text-slate-800">{g.question}</div>
                        <div className="mt-1 flex justify-between text-slate-500">
                          <span>7日未命中：{g.miss_count} 次</span>
                          <span className="font-medium text-amber-700">责任方：{g.suggested_owner}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center text-xs text-slate-500">
              点击右上角任意报告按钮，由对话 LLM 结合实时可观测指标与知识库生成运营分析报告
            </div>
          )}
        </div>
      )}
    </div>
  );
};
