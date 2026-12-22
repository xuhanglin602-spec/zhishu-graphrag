export type NavSection =
  | 'architecture'
  | 'scenarios'
  | 'integration'
  | 'workbench'
  | 'governance'
  | 'models';

export interface RoleDef {
  id: 'super_admin' | 'tenant_admin' | 'member';
  name: string;
  en: string;
  description: string;
  permissions: string[];
}

export interface TenantQuota {
  rate_limit_rpm: number;
  max_docs: number;
  monthly_budget_cny: number;
  spent_cny: number;
  cache_namespace: string;
  index_namespace: string;
  graph_namespace: string;
  cpu_pool: string;
}

export interface TenantSummary {
  id: string;
  name: string;
  industry: string;
  tier: string;
  cloud_sensitivity: string;
  doc_count: number;
  node_count: number;
  edge_count?: number;
  community_count?: number;
  cache_entries?: number;
  quota: TenantQuota;
}

export interface FeatureFlag {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
  impact: string;
  category: string;
}

export interface CloudModeDef {
  id: string;
  name: string;
  en: string;
  tagline: string;
  data_residency: string;
  index_isolation: string;
  model_policy: string;
  compliance: string[];
  allowed_model_scopes: string[];
}

export interface ChatModelDef {
  id: string;
  name: string;
  tier: string;
  scope: 'private' | 'public';
  avg_latency_ms: number;
  cost_per_1k_tokens: number;
  context_window: string;
  use_cases: string[];
  status: string;
}

export interface BootstrapData {
  active_tenant: TenantSummary;
  tenants: TenantSummary[];
  roles: Record<string, RoleDef>;
  active_role: RoleDef;
  feature_flags: Record<string, FeatureFlag>;
  cloud_mode: string;
  cloud_modes: Record<string, CloudModeDef>;
  model_catalog: {
    chat_models: ChatModelDef[];
    embedding_model: {
      id: string;
      name: string;
      dimension: number;
      max_tokens: number;
      avg_latency_ms: number;
      scope: string;
      languages: string;
      status: string;
    };
    extraction_model: {
      id: string;
      name: string;
      scope: string;
      avg_latency_ms: number;
      cost_per_1k_tokens: number;
      tasks: string[];
      status: string;
    };
  };
  external_llm_config: {
    enabled: boolean;
    base_url: string;
    model_name: string;
    has_key: boolean;
  };
  live_stats: {
    total_requests: number;
    rate_limit_blocks: number;
    cache_entries: number;
    active_tasks: number;
    trace_count: number;
  };
}

export interface GraphNode {
  id: string;
  type: string;
  community: string;
  summary: string;
  doc_ids?: string[];
  relevance?: number;
  is_seed?: boolean;
}

export interface GraphEdge {
  source: string;
  target: string;
  relation: string;
  weight?: number;
}

export interface GraphCommunity {
  id: string;
  title: string;
  entities: string[];
  summary: string;
  matched_entity_count?: number;
}

export interface TraceSpan {
  name: string;
  duration_ms: number;
  status: string;
  detail: string;
}

export interface TraceRecord {
  trace_id: string;
  timestamp: string;
  tenant_id: string;
  role: string;
  scenario: string;
  query: string;
  model_used: string;
  model_tier: string;
  cache_hit: boolean;
  total_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  cost_cny: number;
  status: string;
  spans: TraceSpan[];
}

export interface QAResponse {
  trace_id: string;
  tenant_id: string;
  query: string;
  effective_query: string;
  rewritten: boolean;
  answer: string;
  llm_source: string;
  cache_hit: boolean;
  total_ms: number;
  tokens: { prompt: number; completion: number; total: number };
  cost_cny: number;
  routing: {
    model: ChatModelDef;
    complexity_score: number;
    reason: string;
    cloud_mode: string;
    private_enforced: boolean;
    degraded: boolean;
  };
  citations: Array<{
    index: number;
    chunk_id: string;
    doc_id: string;
    doc_title: string;
    content: string;
    vector_score: number;
    bm25_score?: number;
    graph_score: number;
    final_score: number;
    source_tag: string;
  }>;
  subgraph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
    communities: GraphCommunity[];
  };
  flags_applied: { graph_recall: boolean; fusion_rerank: boolean };
  spans: TraceSpan[];
}

export interface RetrievalResponse {
  query: string;
  tenant_id: string;
  flags_applied: { graph_recall: boolean; fusion_rerank: boolean };
  timings_ms: { vector: number; graph: number; rerank: number; total: number };
  vector_results: Array<{
    chunk_id: string;
    doc_id: string;
    doc_title: string;
    content: string;
    entities: string[];
    vector_score: number;
    bm25_score?: number;
  }>;
  graph_results: Array<{
    chunk_id: string;
    doc_id: string;
    doc_title: string;
    content: string;
    entities: string[];
    graph_score: number;
  }>;
  fused_results: Array<{
    chunk_id: string;
    doc_id: string;
    doc_title: string;
    content: string;
    entities: string[];
    vector_score: number;
    bm25_score?: number;
    graph_score: number;
    final_score: number;
    source_tag: string;
  }>;
  subgraph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
    communities: GraphCommunity[];
  };
}
