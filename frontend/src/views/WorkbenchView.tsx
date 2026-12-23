import React, { useEffect, useState } from 'react';
import {
  CheckCircle,
  CircleNotch,
  GitBranch,
  Play,
  SlidersHorizontal,
  Stack,
  Target,
  Trash,
  UploadSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import { apiRequest, getAuthHeaders } from '../api';
import { GraphCanvas } from '../components/GraphCanvas';
import type { BootstrapData, GraphCommunity, GraphEdge, GraphNode, RetrievalResponse } from '../types';

interface WorkbenchViewProps {
  bootstrap: BootstrapData;
  tenantId: string;
  role: string;
  initialTab?: string;
  onActivity: () => void;
  onError: (msg: string) => void;
}

interface AsyncTask {
  task_id: string;
  tenant_id: string;
  doc_title: string;
  category: string;
  status: string;
  current_stage: string;
  progress: number;
  created_at: string;
  stages: Array<{ name: string; status: string; duration_ms: number; detail: string }>;
  summary?: { chunks: number; entities: number; edges: number } | null;
}

interface EvalReport {
  run_id: string;
  timestamp: string;
  verdict: string;
  gate_passed: boolean;
  cloud_mode: string;
  flags_snapshot: Record<string, boolean>;
  baseline: Record<string, number | string>;
  current: Record<string, number>;
  deltas: Record<string, number>;
  cases: Array<{
    id: string;
    type: string;
    query: string;
    hit_rank: number;
    top1_score: number;
    entity_coverage: number;
    latency_ms: number;
    passed: boolean;
  }>;
}

export const WorkbenchView: React.FC<WorkbenchViewProps> = ({
  bootstrap,
  tenantId,
  role,
  initialTab = 'retrieval',
  onActivity,
  onError,
}) => {
  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // 1. Retrieval Engine Lab
  const [labQuery, setLabQuery] = useState('向量召回和图谱召回在融合精排中如何配合？');
  const [overrideGraph, setOverrideGraph] = useState<boolean>(
    bootstrap.feature_flags.enable_graph_recall?.enabled ?? true
  );
  const [overrideRerank, setOverrideRerank] = useState<boolean>(
    bootstrap.feature_flags.enable_rerank?.enabled ?? true
  );
  const [labRes, setLabRes] = useState<RetrievalResponse | null>(null);

  // 2. Graph Platform
  const [graphData, setGraphData] = useState<{
    graph_namespace: string;
    nodes: GraphNode[];
    edges: GraphEdge[];
    communities: GraphCommunity[];
    documents: Array<{ id: string; title: string; category: string; updated_at: string; chunk_count: number }>;
  } | null>(null);

  // 3. Async Tasks
  const [tasks, setTasks] = useState<AsyncTask[]>([]);
  const [docTitle, setDocTitle] = useState('多租户语义缓存与向量索引热切换方案 v1.0');
  const [docCat, setDocCat] = useState('架构方案');
  const [docContent, setDocContent] = useState(
    '为降低高频问答延迟，平台引入「租户级语义缓存」机制，在「API网关」完成租户路由后优先检索「Redis向量缓存」。若命中相似度大于 0.95 则直接返回结果；未命中则进入「检索引擎」执行双路召回。针对大流量扩容，「向量索引」支持跨可用区双写热迁移，由「管控平台」统一编排并上报「可观测Trace」。'
  );
  const [submittingTask, setSubmittingTask] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);

  // 4. Evaluation Platform
  const [evalBaseline, setEvalBaseline] = useState<Record<string, number | string> | null>(null);
  const [evalHistory, setEvalHistory] = useState<EvalReport[]>([]);
  const [evalRunning, setEvalRunning] = useState(false);

  const loadGraph = async () => {
    try {
      const g = await apiRequest<NonNullable<typeof graphData>>('/api/workbench/graph', { tenantId, role });
      setGraphData(g);
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const loadTasks = async () => {
    try {
      const res = await apiRequest<{ tasks: AsyncTask[] }>('/api/workbench/tasks', { tenantId, role });
      setTasks(res.tasks);
      return res.tasks;
    } catch (err) {
      onError((err as Error).message);
      return [];
    }
  };

  const loadEval = async () => {
    try {
      const res = await apiRequest<{
        baseline: Record<string, number | string>;
        history: EvalReport[];
      }>('/api/workbench/eval', { tenantId, role });
      setEvalBaseline(res.baseline);
      setEvalHistory(res.history);
    } catch (err) {
      onError((err as Error).message);
    }
  };

  useEffect(() => {
    setOverrideGraph(bootstrap.feature_flags.enable_graph_recall?.enabled ?? true);
    setOverrideRerank(bootstrap.feature_flags.enable_rerank?.enabled ?? true);
  }, [bootstrap.feature_flags]);

  useEffect(() => {
    loadGraph();
    loadTasks();
    loadEval();
  }, [tenantId, role]);

  // Poll running async tasks
  useEffect(() => {
    const hasRunning = tasks.some((t) => t.status === 'running' || t.status === 'queued');
    if (!hasRunning) return;
    const timer = window.setInterval(async () => {
      const updated = await loadTasks();
      if (!updated.some((t) => t.status === 'running' || t.status === 'queued')) {
        loadGraph();
        onActivity();
      }
    }, 550);
    return () => window.clearInterval(timer);
  }, [tasks]);

  const handleRunLab = async () => {
    try {
      const res = await apiRequest<RetrievalResponse>('/api/app/search', {
        method: 'POST',
        tenantId,
        role,
        body: {
          query: labQuery,
          top_k: 4,
          vector_weight: 0.55,
          graph_weight: 0.45,
          override_graph: overrideGraph,
          override_rerank: overrideRerank,
        },
      });
      setLabRes(res);
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleSubmitTask = async () => {
    if (!docTitle.trim() || !docContent.trim()) return;
    setSubmittingTask(true);
    try {
      await apiRequest('/api/workbench/tasks/ingest', {
        method: 'POST',
        tenantId,
        role,
        body: { title: docTitle.trim(), category: docCat, content: docContent.trim() },
      });
      await loadTasks();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSubmittingTask(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('category', docCat || '上传文档');
      const res = await fetch('/api/workbench/tasks/upload', {
        method: 'POST',
        headers: getAuthHeaders(tenantId, role),
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `上传失败 (${res.status})`);
      await loadTasks();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleDeleteDocument = async (docId: string, title: string) => {
    try {
      await apiRequest(`/api/workbench/documents/${docId}`, {
        method: 'DELETE',
        tenantId,
        role,
      });
      await loadGraph();
      onActivity();
    } catch (err) {
      onError(`删除《${title}》失败：${(err as Error).message}`);
    }
  };

  const handlePromoteBaseline = async (runId: string) => {
    try {
      await apiRequest('/api/workbench/eval/promote', {
        method: 'POST',
        tenantId,
        role,
        body: { run_id: runId },
      });
      await loadEval();
      onActivity();
    } catch (err) {
      onError((err as Error).message);
    }
  };

  const handleRunEval = async () => {
    setEvalRunning(true);
    try {
      await apiRequest<EvalReport>('/api/workbench/eval/run', {
        method: 'POST',
        tenantId,
        role,
      });
      await loadEval();
      onActivity();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setEvalRunning(false);
    }
  };

  const latestEval = evalHistory[0] || null;

  return (
    <div className="space-y-4">
      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'retrieval', label: '检索引擎', icon: SlidersHorizontal },
            { id: 'graph', label: '图谱平台', icon: GitBranch },
            { id: 'tasks', label: '异步任务', icon: Stack },
            { id: 'eval', label: '评测平台', icon: Target },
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
        <span className="font-mono text-xs text-slate-500">
          Index: {bootstrap.active_tenant.quota.index_namespace} · Graph: {bootstrap.active_tenant.quota.graph_namespace}
        </span>
      </div>

      {/* TAB 1: 检索引擎 */}
      {tab === 'retrieval' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-slate-900">检索引擎实验台（向量召回 · 图谱召回 · 融合精排）</h3>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <input
                value={labQuery}
                onChange={(e) => setLabQuery(e.target.value)}
                className="min-w-[260px] flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm outline-none focus:border-blue-500"
              />
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={overrideGraph}
                  onChange={(e) => setOverrideGraph(e.target.checked)}
                  className="accent-blue-600"
                />
                启用图谱召回
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={overrideRerank}
                  onChange={(e) => setOverrideRerank(e.target.checked)}
                  className="accent-blue-600"
                />
                启用融合精排
              </label>
              <button
                type="button"
                onClick={handleRunLab}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                <Play size={14} weight="fill" /> 运行检索对比
              </button>
            </div>
          </div>

          {labRes && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-7">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">融合精排输出 Top-{labRes.fused_results.length}</span>
                  <span className="text-xs tabular-nums text-slate-500">
                    向量 {labRes.timings_ms.vector}ms · 图谱 {labRes.timings_ms.graph}ms · 精排 {labRes.timings_ms.rerank}ms
                  </span>
                </div>
                {labRes.fused_results.map((r, i) => (
                  <div key={r.chunk_id} className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-800">
                        #{i + 1} {r.doc_title}
                      </span>
                      <span className="rounded-md bg-blue-600 px-2 py-0.5 font-semibold tabular-nums text-white">
                        融合分 {r.final_score.toFixed(2)}
                      </span>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-600">{r.content}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] tabular-nums text-slate-500">
                      <span>向量：{r.vector_score.toFixed(2)}</span>
                      <span>·</span>
                      <span>BM25：{(r.bm25_score ?? 0).toFixed(2)}</span>
                      <span>·</span>
                      <span>图谱PPR：{r.graph_score.toFixed(2)}</span>
                      <span>·</span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-blue-700 ring-1 ring-blue-100">
                        {r.source_tag}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-5">
                <div className="text-sm font-bold text-slate-900">图谱召回社区摘要 & 三元组</div>
                {labRes.subgraph.communities.length > 0 ? (
                  labRes.subgraph.communities.map((c) => (
                    <div key={c.id} className="rounded-xl border border-cyan-200 bg-cyan-50/40 p-3 text-xs">
                      <div className="font-bold text-cyan-950">{c.title}</div>
                      <p className="mt-1 leading-relaxed text-slate-700">{c.summary}</p>
                    </div>
                  ))
                ) : (
                  <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
                    图谱召回未启用或无命中社区摘要
                  </div>
                )}
                <div className="space-y-1.5">
                  {labRes.subgraph.edges.slice(0, 6).map((e, i) => (
                    <div key={i} className="rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
                      <strong>{e.source}</strong> —<span className="text-blue-600">{e.relation}</span>→{' '}
                      <strong>{e.target}</strong>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: 图谱平台 */}
      {tab === 'graph' && graphData && (
        <div className="space-y-4">
          <GraphCanvas nodes={graphData.nodes} edges={graphData.edges} height={410} />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-6">
              <h3 className="mb-3 text-sm font-bold text-slate-900">
                社区摘要 ({graphData.communities.length} 个 Louvain 社区)
              </h3>
              <div className="space-y-2.5">
                {graphData.communities.map((c) => (
                  <div key={c.id} className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs">
                    <div className="font-bold text-slate-900">{c.title}</div>
                    <p className="mt-1 leading-relaxed text-slate-600">{c.summary}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {c.entities.map((ent) => (
                        <span
                          key={ent}
                          className="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-blue-700 ring-1 ring-slate-200"
                        >
                          {ent}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-6">
              <h3 className="mb-3 text-sm font-bold text-slate-900">
                已入库文档与三元组存储 ({graphData.documents.length} 篇文档 · {graphData.edges.length} 条三元组)
              </h3>
              <div className="mb-3 space-y-1.5">
                {graphData.documents.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs">
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-slate-800">{d.title}</span>
                      <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-700">
                        {d.category}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="tabular-nums text-slate-500">
                        {d.chunk_count} 切片 · {d.updated_at}
                      </span>
                      <button
                        type="button"
                        title={`删除《${d.title}》并重建索引与社区`}
                        onClick={() => handleDeleteDocument(d.id, d.title)}
                        className="cursor-pointer rounded p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="max-h-52 space-y-1 overflow-y-auto border-t border-slate-100 pt-2 text-xs">
                {graphData.edges.map((e, i) => (
                  <div key={i} className="flex items-center justify-between rounded-lg px-2 py-1 hover:bg-slate-50">
                    <span>
                      <strong className="text-slate-800">{e.source}</strong>{' '}
                      <span className="text-blue-600">[{e.relation}]</span>{' '}
                      <strong className="text-slate-800">{e.target}</strong>
                    </span>
                    <span className="tabular-nums text-[11px] text-slate-400">w={e.weight ?? 0.9}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: 异步任务 */}
      {tab === 'tasks' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-5">
            <div className="flex items-center gap-2">
              <UploadSimple size={18} weight="duotone" className="text-blue-600" />
              <h3 className="text-sm font-bold text-slate-900">提交新文档触发异步入库与构图</h3>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              提交后将自动异步执行 <strong>解析 → 切片 → 向量化 → 构图</strong>，完成后立即进入当前租户的向量索引与知识图谱，马上可被问答搜到！
            </p>
            <div className="mt-3 space-y-3">
              <div>
                <label htmlFor="ingest-title" className="block text-xs font-semibold text-slate-700">
                  文档标题
                </label>
                <input
                  id="ingest-title"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="ingest-cat" className="block text-xs font-semibold text-slate-700">
                  知识分类
                </label>
                <input
                  id="ingest-cat"
                  value={docCat}
                  onChange={(e) => setDocCat(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="ingest-content" className="block text-xs font-semibold text-slate-700">
                  文档正文（建议用「」标出关键实体以便构图观察）
                </label>
                <textarea
                  id="ingest-content"
                  rows={5}
                  value={docContent}
                  onChange={(e) => setDocContent(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-xs leading-relaxed outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="button"
                disabled={submittingTask}
                onClick={handleSubmitTask}
                className="w-full cursor-pointer rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
              >
                {submittingTask ? '正在派发异步任务...' : '启动 4 阶段异步入库流水线'}
              </button>

              <div className="relative rounded-xl border border-dashed border-blue-300 bg-blue-50/40 p-3 text-center">
                <label className="block cursor-pointer text-xs font-semibold text-blue-700">
                  <input
                    type="file"
                    accept=".pdf,.docx,.md,.txt,.csv,.json"
                    onChange={handleFileUpload}
                    disabled={uploadingFile}
                    className="hidden"
                  />
                  {uploadingFile
                    ? '正在上传并解析文件...'
                    : '或点击上传本地文件 (.pdf / .docx / .md / .txt)'}
                </label>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  后端将调用 pypdfium2 / python-docx 真实解析并执行 Louvain 重聚类
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-3 lg:col-span-7">
            {tasks.map((t) => (
              <div key={t.task_id} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-400">{t.task_id}</span>
                      <span className="text-sm font-bold text-slate-900">{t.doc_title}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      创建于 {t.created_at} · 当前阶段：{t.current_stage}
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      t.status === 'completed'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-blue-50 text-blue-700'
                    }`}
                  >
                    {t.status === 'completed' ? '已完成' : `${t.progress}% 处理中`}
                  </span>
                </div>

                {/* Progress bar */}
                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full transition-all duration-300 ${
                      t.status === 'completed' ? 'bg-emerald-500' : 'bg-blue-600'
                    }`}
                    style={{ width: `${t.progress}%` }}
                  />
                </div>

                {/* 4 Stages */}
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {t.stages.map((s) => (
                    <div
                      key={s.name}
                      className={`rounded-xl border p-2.5 text-xs ${
                        s.status === 'done'
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : s.status === 'running'
                          ? 'border-blue-300 bg-blue-50/60'
                          : 'border-slate-200 bg-slate-50/50'
                      }`}
                    >
                      <div className="flex items-center justify-between font-semibold text-slate-800">
                        <span className="inline-flex items-center gap-1.5">
                          {s.status === 'done' ? (
                            <CheckCircle size={14} weight="fill" className="text-emerald-600" />
                          ) : s.status === 'running' ? (
                            <CircleNotch size={14} className="animate-spin text-blue-600" />
                          ) : (
                            <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                          )}
                          {s.name}
                        </span>
                        {s.duration_ms > 0 && (
                          <span className="tabular-nums text-[11px] text-slate-500">{s.duration_ms}ms</span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-600">{s.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: 评测平台 */}
      {tab === 'eval' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5">
            <div>
              <h3 className="text-sm font-bold text-slate-900">评测平台 · 四层指标与基线回归门禁</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                基线版本：{String(evalBaseline?.version || 'N/A')} · 可前往「管控平台 → 降级开关」关闭图谱召回后重新点击回归，真实触发质量劣化告警。
              </p>
            </div>
            <button
              type="button"
              disabled={evalRunning}
              onClick={handleRunEval}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              <Play size={15} weight="fill" />
              {evalRunning ? '正在执行四层评测集...' : '运行基线回归测试'}
            </button>
          </div>

          {/* 4-Tier Metrics Grid */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {[
              {
                layer: 'L1 · 召回层',
                metrics: [
                  { label: 'Recall@5', key: 'recall_at_5', fmt: (v: number) => `${(v * 100).toFixed(1)}%` },
                  { label: '图谱命中率', key: 'graph_hit_rate', fmt: (v: number) => `${(v * 100).toFixed(1)}%` },
                ],
              },
              {
                layer: 'L2 · 排序层',
                metrics: [
                  { label: 'MRR@5', key: 'mrr_at_5', fmt: (v: number) => v.toFixed(3) },
                  { label: 'NDCG@5', key: 'ndcg_at_5', fmt: (v: number) => v.toFixed(3) },
                ],
              },
              {
                layer: 'L3 · 生成层',
                metrics: [
                  { label: '忠实度 Faithfulness', key: 'faithfulness', fmt: (v: number) => `${(v * 100).toFixed(1)}%` },
                  { label: '回答相关性', key: 'answer_relevance', fmt: (v: number) => `${(v * 100).toFixed(1)}%` },
                ],
              },
              {
                layer: 'L4 · 系统层',
                metrics: [
                  { label: 'P95 延迟', key: 'p95_latency_ms', fmt: (v: number) => `${v} ms`, lowerBetter: true },
                  { label: '千次调用成本', key: 'cost_per_1k_cny', fmt: (v: number) => `¥${v.toFixed(2)}`, lowerBetter: true },
                ],
              },
            ].map((tier) => (
              <div key={tier.layer} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-bold uppercase tracking-wider text-blue-700">{tier.layer}</div>
                <div className="mt-3 space-y-3">
                  {tier.metrics.map((m: { label: string; key: string; fmt: (v: number) => string; lowerBetter?: boolean }) => {
                    const baseVal = Number(evalBaseline?.[m.key] ?? 0);
                    const curVal = latestEval ? latestEval.current[m.key] : baseVal;
                    const delta = latestEval ? latestEval.deltas[m.key] : 0;
                    const isGood = m.lowerBetter ? delta <= 0 : delta >= -0.02;
                    return (
                      <div key={m.key} className="rounded-xl bg-slate-50 p-3">
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span>{m.label}</span>
                          <span className="tabular-nums">基线 {m.fmt(baseVal)}</span>
                        </div>
                        <div className="mt-1 flex items-baseline justify-between">
                          <span className="text-lg font-bold tabular-nums text-slate-900">{m.fmt(curVal)}</span>
                          {latestEval && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                                isGood ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {delta >= 0 ? '+' : ''}
                              {m.key.includes('ms') || m.key.includes('cost')
                                ? delta
                                : `${(delta * 100).toFixed(1)}%`}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {latestEval && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {latestEval.gate_passed ? (
                    <CheckCircle size={20} weight="fill" className="text-emerald-600" />
                  ) : (
                    <WarningCircle size={20} weight="fill" className="text-rose-600" />
                  )}
                  <span
                    className={`text-sm font-bold ${
                      latestEval.gate_passed ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {latestEval.verdict}
                  </span>
                  <button
                    type="button"
                    onClick={() => handlePromoteBaseline(latestEval.run_id)}
                    className="ml-2 cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    设为新基线
                  </button>
                </div>
                <span className="font-mono text-xs text-slate-400">
                  Run {latestEval.run_id} · {latestEval.timestamp} · 图谱召回=
                  {latestEval.flags_snapshot.enable_graph_recall ? 'ON' : 'OFF'} · 融合精排=
                  {latestEval.flags_snapshot.enable_rerank ? 'ON' : 'OFF'}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">用例类型</th>
                      <th className="py-2 pr-3">评测问题</th>
                      <th className="py-2 pr-3">命中排名</th>
                      <th className="py-2 pr-3">实体覆盖</th>
                      <th className="py-2 pr-3">延迟</th>
                      <th className="py-2">结论</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {latestEval.cases.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 pr-3 font-medium text-slate-600">{c.type}</td>
                        <td className="py-2.5 pr-3 text-slate-800">{c.query}</td>
                        <td className="py-2.5 pr-3 tabular-nums">
                          {c.hit_rank > 0 ? `Rank #${c.hit_rank}` : '未命中'}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums">{Math.round(c.entity_coverage * 100)}%</td>
                        <td className="py-2.5 pr-3 tabular-nums">{c.latency_ms}ms</td>
                        <td className="py-2.5">
                          <span
                            className={`rounded-full px-2 py-0.5 font-semibold ${
                              c.passed ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {c.passed ? 'PASS' : 'WARN'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
