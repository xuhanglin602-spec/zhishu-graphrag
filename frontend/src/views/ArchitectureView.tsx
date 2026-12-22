import React from 'react';
import {
  ArrowDown,
  ArrowRight,
  Brain,
  ChatCircleDots,
  Cloud,
  Cpu,
  Database,
  GitBranch,
  Key,
  Lightning,
  MagnifyingGlass,
  PlugsConnected,
  Pulse,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
  Stack,
  Target,
  ToggleLeft,
  UsersThree,
} from '@phosphor-icons/react';
import type { BootstrapData, NavSection } from '../types';

interface ArchitectureViewProps {
  data: BootstrapData;
  onNavigate: (section: NavSection, subTab?: string) => void;
}

export const ArchitectureView: React.FC<ArchitectureViewProps> = ({ data, onNavigate }) => {
  const { active_tenant, feature_flags, cloud_mode, cloud_modes, live_stats, active_role } = data;
  const activeCloud = cloud_modes[cloud_mode];
  const flagsList = Object.values(feature_flags);
  const enabledFlagCount = flagsList.filter((f) => f.enabled).length;

  return (
    <div className="space-y-5">
      {/* Compact Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white px-6 py-4 shadow-xs">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-bold tracking-tight text-slate-900">
              企业级 GraphRAG AI 应用平台 · 实时交互架构全景
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              全链路实时可交互
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            点击架构图中任意功能模块，即可进入对应的真实工作台进行问答、混合检索、图谱构建、限流测试、基线回归与降级演练。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2">
            <div className="text-slate-500">当前租户知识资产</div>
            <div className="mt-0.5 font-semibold tabular-nums text-slate-900">
              {active_tenant.doc_count} 文档 · {active_tenant.node_count} 实体 · {active_tenant.edge_count ?? 0} 关系
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2">
            <div className="text-slate-500">累计调用 / 拦截</div>
            <div className="mt-0.5 font-semibold tabular-nums text-slate-900">
              {live_stats.total_requests} 请求 ·{' '}
              <span className={live_stats.rate_limit_blocks > 0 ? 'text-amber-600' : 'text-slate-600'}>
                {live_stats.rate_limit_blocks} 限流
              </span>
            </div>
          </div>
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2">
            <div className="text-blue-700">当前部署与开关</div>
            <div className="mt-0.5 font-semibold text-blue-900">
              {activeCloud?.name} · {enabledFlagCount}/{flagsList.length} 开关开启
            </div>
          </div>
        </div>
      </div>

      {/* Main Architecture Blueprint (Faithfully mirroring the uploaded diagram) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left 4 Layers (9 columns on XL) */}
        <div className="space-y-2.5 xl:col-span-9">
          {/* Layer 1: 应用场景 */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <button
              type="button"
              onClick={() => onNavigate('scenarios', 'qa')}
              className="group flex cursor-pointer items-center justify-center rounded-2xl border border-sky-200/90 bg-gradient-to-b from-[#E6F3FC] to-[#DCEEFB] px-4 py-5 text-center transition hover:border-blue-400 hover:shadow-sm md:col-span-3"
            >
              <div>
                <div className="text-base font-bold tracking-wider text-slate-800">应用场景</div>
                <div className="mt-1 text-xs text-sky-700">用户端业务入口</div>
              </div>
            </button>
            <div className="flex flex-col justify-center rounded-2xl border border-sky-100 bg-[#F4F9FD] p-4 md:col-span-9">
              <div className="flex flex-wrap gap-2.5">
                {[
                  { id: 'qa', label: '知识问答', icon: Sparkle, desc: 'GraphRAG 溯源回答' },
                  { id: 'chat', label: '多轮对话', icon: ChatCircleDots, desc: '上下文改写记忆' },
                  { id: 'search', label: '文档检索', icon: MagnifyingGlass, desc: '混合召回对比' },
                  { id: 'graph', label: '关系查询', icon: GitBranch, desc: '多跳路径穿透' },
                  { id: 'ops', label: '辅助运营', icon: Pulse, desc: '周报与盲区洞察' },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onNavigate('scenarios', item.id)}
                      className="group flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-blue-400 hover:shadow-sm"
                    >
                      <Icon size={16} weight="duotone" className="text-blue-600" />
                      <div>
                        <div className="text-sm font-semibold text-slate-800 group-hover:text-blue-700">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-slate-500">{item.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* API Connector */}
          <div className="grid grid-cols-1 md:grid-cols-12">
            <div className="md:col-span-3" />
            <div className="flex items-center justify-center gap-1.5 py-0.5 text-xs font-semibold text-blue-600 md:col-span-9">
              <ArrowDown size={14} weight="bold" />
              <span>API</span>
            </div>
          </div>

          {/* Layer 2: 集成平台 */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <button
              type="button"
              onClick={() => onNavigate('integration', 'gateway')}
              className="group flex cursor-pointer items-center justify-center rounded-2xl border border-sky-200/90 bg-gradient-to-b from-[#E6F3FC] to-[#DCEEFB] px-4 py-5 text-center transition hover:border-blue-400 hover:shadow-sm md:col-span-3"
            >
              <div>
                <div className="text-base font-bold tracking-wider text-slate-800">集成平台</div>
                <div className="mt-1 text-xs text-sky-700">网关 · 门户 · 对接</div>
              </div>
            </button>
            <div className="flex flex-col justify-center rounded-2xl border border-sky-100 bg-[#F4F9FD] p-4 md:col-span-9">
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => onNavigate('integration', 'gateway')}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-blue-400"
                >
                  <ShieldCheck size={16} weight="duotone" className="text-blue-600" />
                  <div>
                    <div className="text-sm font-semibold text-slate-800">
                      API网关 · 鉴权 / 租户路由 / 限流
                    </div>
                    <div className="text-[11px] tabular-nums text-slate-500">
                      配额 {active_tenant.quota.rate_limit_rpm} RPM ·{' '}
                      {feature_flags.enable_rate_limit?.enabled ? '限流保护中' : '限流已关闭'}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('governance', 'tenants')}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-blue-400"
                >
                  <Key size={16} weight="duotone" className="text-slate-600" />
                  <div>
                    <div className="text-sm font-semibold text-slate-800">管理端</div>
                    <div className="text-[11px] text-slate-500">当前角色：{active_role.name}</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('scenarios', 'qa')}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-blue-400"
                >
                  <UsersThree size={16} weight="duotone" className="text-slate-600" />
                  <div>
                    <div className="text-sm font-semibold text-slate-800">用户端</div>
                    <div className="text-[11px] text-slate-500">5大业务场景入口</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('integration', 'thirdparty')}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-blue-400"
                >
                  <PlugsConnected size={16} weight="duotone" className="text-cyan-600" />
                  <div>
                    <div className="text-sm font-semibold text-slate-800">第三方系统对接</div>
                    <div className="text-[11px] text-slate-500">OpenAI 兼容 / Webhook</div>
                  </div>
                </button>
              </div>
            </div>
          </div>

          {/* API Connector */}
          <div className="grid grid-cols-1 md:grid-cols-12">
            <div className="md:col-span-3" />
            <div className="flex items-center justify-center gap-1.5 py-0.5 text-xs font-semibold text-blue-600 md:col-span-9">
              <ArrowDown size={14} weight="bold" />
              <span>API</span>
            </div>
          </div>

          {/* Layer 3: 作业平台 */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <button
              type="button"
              onClick={() => onNavigate('workbench', 'retrieval')}
              className="group flex cursor-pointer items-center justify-center rounded-2xl border border-sky-200/90 bg-gradient-to-b from-[#E6F3FC] to-[#DCEEFB] px-4 py-6 text-center transition hover:border-blue-400 hover:shadow-sm md:col-span-3"
            >
              <div>
                <div className="text-base font-bold tracking-wider text-slate-800">作业平台</div>
                <div className="mt-1 text-xs text-sky-700">检索 · 图谱 · 任务 · 评测</div>
              </div>
            </button>
            <div className="rounded-2xl border border-sky-100 bg-[#F4F9FD] p-4 md:col-span-9">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => onNavigate('workbench', 'retrieval')}
                  className="flex cursor-pointer items-start justify-between rounded-xl border border-slate-200/90 bg-white p-3.5 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-blue-400"
                >
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                      <SlidersHorizontal size={16} weight="duotone" className="text-blue-600" />
                      检索引擎
                    </div>
                    <div className="mt-1 text-xs text-slate-600">向量召回 · 图谱召回 · 融合精排</div>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      feature_flags.enable_graph_recall?.enabled
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {feature_flags.enable_graph_recall?.enabled ? '混合全开' : '已降级纯向量'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate('workbench', 'graph')}
                  className="flex cursor-pointer items-start justify-between rounded-xl border border-slate-200/90 bg-white p-3.5 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-blue-400"
                >
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                      <GitBranch size={16} weight="duotone" className="text-cyan-600" />
                      图谱平台
                    </div>
                    <div className="mt-1 text-xs text-slate-600">实体/关系抽取 · 图存储 · 社区摘要</div>
                  </div>
                  <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium tabular-nums text-blue-700">
                    {active_tenant.community_count ?? 0} 社区
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate('workbench', 'tasks')}
                  className="flex cursor-pointer items-start justify-between rounded-xl border border-slate-200/90 bg-white p-3.5 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-blue-400"
                >
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                      <Stack size={16} weight="duotone" className="text-indigo-600" />
                      异步任务
                    </div>
                    <div className="mt-1 text-xs text-slate-600">解析 · 切片 · 向量化 · 构图</div>
                  </div>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    在线入库
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate('workbench', 'eval')}
                  className="flex cursor-pointer items-start justify-between rounded-xl border border-slate-200/90 bg-white p-3.5 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-blue-400"
                >
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                      <Target size={16} weight="duotone" className="text-emerald-600" />
                      评测平台
                    </div>
                    <div className="mt-1 text-xs text-slate-600">四层指标 · 基线回归</div>
                  </div>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                    回归门禁
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* API Connector */}
          <div className="grid grid-cols-1 md:grid-cols-12">
            <div className="md:col-span-3" />
            <div className="flex items-center justify-center gap-1.5 py-0.5 text-xs font-semibold text-blue-600 md:col-span-9">
              <ArrowDown size={14} weight="bold" />
              <span>API</span>
            </div>
          </div>

          {/* Layer 4: 管控平台 */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <button
              type="button"
              onClick={() => onNavigate('governance', 'tenants')}
              className="group flex cursor-pointer items-center justify-center rounded-2xl border border-sky-200/90 bg-gradient-to-b from-[#E6F3FC] to-[#DCEEFB] px-4 py-6 text-center transition hover:border-blue-400 hover:shadow-sm md:col-span-3"
            >
              <div>
                <div className="text-base font-bold tracking-wider text-slate-800">管控平台</div>
                <div className="mt-1 text-xs text-sky-700">隔离 · 观测 · 容灾 · 云形态</div>
              </div>
            </button>
            <div className="rounded-2xl border border-sky-100 bg-[#F4F9FD] p-4 md:col-span-9">
              <div className="flex flex-wrap gap-2.5">
                {[
                  {
                    tab: 'tenants',
                    label: '多租户隔离（数据/索引/缓存/资源）',
                    sub: `${data.tenants.length} 个隔离租户`,
                    icon: Database,
                  },
                  {
                    tab: 'rbac',
                    label: '权限体系（三角色）',
                    sub: '平台超管 / 租户管理 / 成员',
                    icon: ShieldCheck,
                  },
                  {
                    tab: 'trace',
                    label: '可观测 Trace · 成本统计',
                    sub: `${live_stats.trace_count} 条实时链路`,
                    icon: Pulse,
                  },
                  {
                    tab: 'flags',
                    label: '降级开关（feature flag）',
                    sub: `${enabledFlagCount}/${flagsList.length} 启用`,
                    icon: ToggleLeft,
                  },
                  {
                    tab: 'cloud',
                    label: '公有云 / 私有云 / 混合云',
                    sub: `当前：${activeCloud?.name}`,
                    icon: Cloud,
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.tab}
                      type="button"
                      onClick={() => onNavigate('governance', item.tab)}
                      className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-blue-400"
                    >
                      <Icon size={16} weight="duotone" className="text-blue-600" />
                      <div>
                        <div className="text-sm font-semibold text-slate-800">{item.label}</div>
                        <div className="text-[11px] text-slate-500">{item.sub}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: 模型平台 (3 columns on XL, warm terracotta matching the diagram) */}
        <div className="flex flex-col gap-3 xl:col-span-3">
          <button
            type="button"
            onClick={() => onNavigate('models', 'router')}
            className="cursor-pointer rounded-2xl border border-orange-200 bg-gradient-to-b from-[#FCEEE4] to-[#F9E4D4] px-4 py-3.5 text-center transition hover:border-orange-400 hover:shadow-xs"
          >
            <div className="text-base font-bold tracking-wider text-orange-950">模型平台</div>
            <div className="mt-0.5 text-xs text-orange-800/80">统一模型网关与调度中心</div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('models', 'router')}
            className="group flex flex-1 cursor-pointer flex-col justify-between rounded-2xl border border-orange-200/80 bg-white p-4 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-orange-400 hover:shadow-sm"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <Brain size={18} weight="duotone" className="text-orange-600" />
                  对话 LLM · 分层路由
                </span>
                <ArrowRight size={14} className="text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-orange-600" />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                按查询复杂度、租户敏感度与降级状态，自动在 L1快反 / L2均衡 / L3推理 / 私有旗舰 间动态路由。
              </p>
            </div>
            <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
              {data.model_catalog.chat_models.slice(0, 3).map((m) => (
                <div key={m.id} className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">{m.name}</span>
                  <span className="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-medium text-orange-700">
                    {m.tier.split(' ')[0]}
                  </span>
                </div>
              ))}
              {feature_flags.force_fast_llm?.enabled && (
                <div className="mt-1 rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800">
                  降级生效中：全量流量已锁至 L1 轻量层
                </div>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('models', 'embedding')}
            className="group flex flex-1 cursor-pointer flex-col justify-between rounded-2xl border border-orange-200/80 bg-white p-4 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-orange-400 hover:shadow-sm"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <Cpu size={18} weight="duotone" className="text-orange-600" />
                  嵌入模型
                </span>
                <ArrowRight size={14} className="text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-orange-600" />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                为异步入库与在线检索提供高维多语种稠密+稀疏混合向量编码。
              </p>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs">
              <span className="font-semibold text-slate-800">{data.model_catalog.embedding_model.name}</span>
              <span className="tabular-nums text-slate-500">
                {data.model_catalog.embedding_model.dimension}D · {data.model_catalog.embedding_model.avg_latency_ms}ms
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('models', 'extract')}
            className="group flex flex-1 cursor-pointer flex-col justify-between rounded-2xl border border-orange-200/80 bg-white p-4 text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-orange-400 hover:shadow-sm"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <Lightning size={18} weight="duotone" className="text-orange-600" />
                  抽取 LLM · 构图/摘要
                </span>
                <ArrowRight size={14} className="text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-orange-600" />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                驱动图谱平台的实体识别、关系三元组抽取与社区高层摘要生成。
              </p>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs">
              <span className="font-semibold text-slate-800">{data.model_catalog.extraction_model.name}</span>
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                私有部署
              </span>
            </div>
          </button>
        </div>
      </div>

      {/* Quick Demo Walkthrough Strip */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
          推荐体验路径（验证五大平台真实联动）
        </div>
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
          {[
            {
              step: '01',
              title: '混合 GraphRAG 问答',
              desc: '提问并查看向量召回 + 2跳图谱 + 融合精排与 Trace 耗时',
              action: () => onNavigate('scenarios', 'qa'),
            },
            {
              step: '02',
              title: '异步入库与自动构图',
              desc: '提交一段新文档，实时观看解析→切片→向量化→构图并立即检索',
              action: () => onNavigate('workbench', 'tasks'),
            },
            {
              step: '03',
              title: '降级演练 + 基线回归',
              desc: '在管控平台关闭“图谱召回”，再去评测平台跑回归观察告警',
              action: () => onNavigate('governance', 'flags'),
            },
            {
              step: '04',
              title: '多租户与限流隔离',
              desc: '切换顶部租户或角色，在集成平台连续压测触发真实 429 限流',
              action: () => onNavigate('integration', 'gateway'),
            },
          ].map((item) => (
            <button
              key={item.step}
              type="button"
              onClick={item.action}
              className="group flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-left transition hover:border-blue-300 hover:bg-blue-50/40"
            >
              <span className="rounded-lg bg-blue-600 px-2 py-0.5 font-mono text-xs font-bold text-white">
                {item.step}
              </span>
              <div>
                <div className="text-xs font-bold text-slate-800 group-hover:text-blue-700">{item.title}</div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{item.desc}</div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
