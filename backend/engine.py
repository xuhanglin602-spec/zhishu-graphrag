"""Facade orchestrating SQLite persistence, BM25+SVD retrieval, NetworkX GraphRAG, JWT/TokenBucket gateway & real eval."""

from __future__ import annotations

import asyncio
import copy
import json
import re
import threading
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Generator

import numpy as np

from evaluation import run_benchmark_evaluation
from gateway import TokenBucketRateLimiter, format_prometheus_metrics
from graph_engine import TenantGraphEngine
from pipeline import parse_uploaded_file, semantic_chunk_text
from retrieval import TenantVectorIndex, fusion_rerank, jieba_tokenize
from seed_data import CLOUD_MODES, DEFAULT_FEATURE_FLAGS, MODEL_CATALOG, ROLES_MATRIX
from storage import SQLiteStore, TenantSemanticCache


class PlatformState:
    """Thread-safe multi-tenant enterprise GraphRAG platform orchestrator."""

    def __init__(self, db_path: str | Path | None = None) -> None:
        self.store = SQLiteStore(db_path=db_path)
        self.semantic_cache = TenantSemanticCache(max_size=128, ttl_seconds=1800.0, sim_threshold=0.93)
        self.rate_limiter = TokenBucketRateLimiter()
        self._state_lock = threading.RLock()

        self.tenants: dict[str, dict[str, Any]] = {}
        self.vector_indexes: dict[str, TenantVectorIndex] = {}
        self.graph_engines: dict[str, TenantGraphEngine] = {}
        self.feature_flags: dict[str, dict[str, Any]] = {}
        self.cloud_mode: str = "hybrid"
        self.external_llm_config: dict[str, Any] = {}
        self.webhook_logs: list[dict[str, Any]] = []
        self.traces: list[dict[str, Any]] = []
        self.async_tasks: list[dict[str, Any]] = []
        self.eval_history: list[dict[str, Any]] = []
        self.total_requests: int = 128
        self.rate_limit_blocks: int = 0
        self.cache_hits: int = 24

        self._load_from_store()

    def _load_from_store(self) -> None:
        self.tenants = self.store.load_all_tenants()
        self.feature_flags = self.store.get_config("feature_flags", DEFAULT_FEATURE_FLAGS)
        self.cloud_mode = self.store.get_config("cloud_mode", "hybrid")
        self.external_llm_config = self.store.get_config(
            "external_llm_config",
            {"enabled": False, "base_url": "https://api.openai.com/v1", "api_key": "", "model_name": "gpt-4o-mini"},
        )
        self.webhook_logs = self.store.get_config("webhook_logs", [])
        counters = self.store.get_config("counters", {"total_requests": 128, "rate_limit_blocks": 0, "cache_hits": 24})
        self.total_requests = int(counters.get("total_requests", 128))
        self.rate_limit_blocks = int(counters.get("rate_limit_blocks", 0))
        self.cache_hits = int(counters.get("cache_hits", 24))

        self.traces = self.store.load_traces(limit=80)
        self.async_tasks = self.store.load_tasks(limit=40)
        self.eval_history = self.store.load_eval_runs(limit=30)

        self.vector_indexes = {}
        self.graph_engines = {}
        for tid, t in self.tenants.items():
            self._rebuild_tenant_indexes(tid, t)

    def _rebuild_tenant_indexes(self, tenant_id: str, tenant: dict[str, Any] | None = None) -> None:
        t = tenant or self.tenants[tenant_id]
        all_chunks: list[dict[str, Any]] = []
        for doc in t["documents"]:
            all_chunks.extend(doc["chunks"])
        self.vector_indexes[tenant_id] = TenantVectorIndex(all_chunks, n_components=48)
        self.graph_engines[tenant_id] = TenantGraphEngine(t["graph"])

    def _persist_counters(self) -> None:
        self.store.set_config(
            "counters",
            {
                "total_requests": self.total_requests,
                "rate_limit_blocks": self.rate_limit_blocks,
                "cache_hits": self.cache_hits,
            },
        )

    def reset_database(self) -> None:
        self.store.reset_to_seed()
        self.semantic_cache.clear_all()
        self.rate_limiter.reset_all()
        self._load_from_store()

    # ---------- Tenant, RBAC & Gateway Helpers ----------
    def get_tenant(self, tenant_id: str) -> dict[str, Any]:
        return self.tenants.get(tenant_id) or next(iter(self.tenants.values()))

    def resolve_api_key(self, raw_key: str) -> tuple[str, str] | None:
        for tid, t in self.tenants.items():
            for k in t.get("api_keys", []):
                if k["key"] == raw_key and k.get("status") == "active":
                    return tid, k.get("role", "member")
        return None

    def check_permission(self, role: str, permission: str) -> bool:
        role_obj = ROLES_MATRIX.get(role) or ROLES_MATRIX["member"]
        return permission in role_obj["permissions"]

    def check_rate_limit(self, tenant_id: str) -> tuple[bool, int, int, int]:
        tenant = self.get_tenant(tenant_id)
        limit = int(tenant["quota"]["rate_limit_rpm"])
        enforce = bool(self.feature_flags["enable_rate_limit"]["enabled"])
        allowed, remaining, cap, retry_after = self.rate_limiter.allow(tenant_id, limit, enforce=enforce)
        if not allowed:
            self.rate_limit_blocks += 1
            self._persist_counters()
        return allowed, remaining, cap, retry_after

    def record_trace(self, trace: dict[str, Any]) -> None:
        with self._state_lock:
            self.traces.insert(0, trace)
            if len(self.traces) > 80:
                self.traces = self.traces[:80]
            self.store.save_trace(trace)

            self.total_requests += 1
            if trace.get("cache_hit"):
                self.cache_hits += 1
            self._persist_counters()

            tenant = self.get_tenant(trace["tenant_id"])
            tenant["quota"]["spent_cny"] = round(
                tenant["quota"]["spent_cny"] + float(trace.get("cost_cny", 0.0)), 4
            )
            self.store.save_tenant_meta(tenant)

    def get_prometheus_metrics(self) -> str:
        return format_prometheus_metrics(
            total_requests=self.total_requests,
            rate_limit_blocks=self.rate_limit_blocks,
            cache_hits=self.cache_hits,
            traces=self.traces,
            tenants=self.tenants,
        )

    # ---------- Feature Flag & Cloud Config Mutations ----------
    def set_feature_flag(self, key: str, enabled: bool) -> dict[str, Any]:
        if key not in self.feature_flags:
            raise KeyError(key)
        self.feature_flags[key]["enabled"] = enabled
        self.store.set_config("feature_flags", self.feature_flags)
        if key in ("enable_graph_recall", "enable_rerank", "force_fast_llm"):
            self.semantic_cache.clear_all()
        return self.feature_flags[key]

    def set_cloud_mode(self, mode: str) -> dict[str, Any]:
        if mode not in CLOUD_MODES:
            raise ValueError(f"Invalid cloud mode: {mode}")
        self.cloud_mode = mode
        self.store.set_config("cloud_mode", mode)
        self.semantic_cache.clear_all()
        return CLOUD_MODES[mode]

    def save_external_llm_config(self, enabled: bool, base_url: str, model_name: str, api_key: str) -> dict[str, Any]:
        self.external_llm_config["enabled"] = enabled
        self.external_llm_config["base_url"] = base_url
        self.external_llm_config["model_name"] = model_name
        if api_key.strip():
            self.external_llm_config["api_key"] = api_key.strip()
        self.store.set_config("external_llm_config", self.external_llm_config)
        return self.external_llm_config

    def append_webhook_log(self, entry: dict[str, Any]) -> None:
        self.webhook_logs.insert(0, entry)
        self.webhook_logs = self.webhook_logs[:40]
        self.store.set_config("webhook_logs", self.webhook_logs)

    # ---------- Hybrid Retrieval Engine (BM25 + SVD Dense + NetworkX PPR + RRF) ----------
    def retrieve(
        self,
        tenant_id: str,
        query: str,
        top_k: int = 4,
        vector_weight: float = 0.55,
        graph_weight: float = 0.45,
        override_graph: bool | None = None,
        override_rerank: bool | None = None,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        tenant = self.get_tenant(tenant_id)
        use_graph = self.feature_flags["enable_graph_recall"]["enabled"] if override_graph is None else override_graph
        use_rerank = self.feature_flags["enable_rerank"]["enabled"] if override_rerank is None else override_rerank

        all_chunks: list[dict[str, Any]] = []
        for doc in tenant["documents"]:
            all_chunks.extend(doc["chunks"])

        vec_idx = self.vector_indexes[tenant_id]
        graph_eng = self.graph_engines[tenant_id]

        # 1. Dense Vector + Okapi BM25 Recall
        tv0 = time.perf_counter()
        vec_bm25_items = vec_idx.search_vector_and_bm25(query)
        vec_ms = max(4, int((time.perf_counter() - tv0) * 1000))

        # 2. NetworkX Personalized PageRank Graph Recall + Louvain Community Summaries
        tg0 = time.perf_counter()
        graph_chunk_scores: dict[str, float] = {}
        subgraph: dict[str, Any] = {"nodes": [], "edges": [], "communities": []}
        if use_graph:
            top_vec_sorted = sorted(vec_bm25_items, key=lambda x: x["combined_lexical_dense"], reverse=True)
            boost_ents = top_vec_sorted[0]["entities"][:3] if (top_vec_sorted and top_vec_sorted[0]["combined_lexical_dense"] > 0.16) else []
            graph_chunk_scores, subgraph = graph_eng.recall_subgraph(
                query=query,
                all_chunks=all_chunks,
                seed_boost_entities=boost_ents,
                top_entities=8,
            )
        graph_ms = max(3, int((time.perf_counter() - tg0) * 1000)) if use_graph else 0

        # 3. Weighted RRF + Cross-Feature Rerank
        tr0 = time.perf_counter()
        vector_results, graph_results, fused_results = fusion_rerank(
            query=query,
            vector_bm25_items=vec_bm25_items,
            graph_chunk_scores=graph_chunk_scores,
            entity_centrality=graph_eng.centrality,
            top_k=top_k,
            vector_weight=vector_weight,
            graph_weight=graph_weight,
            use_graph=use_graph,
            use_rerank=use_rerank,
        )
        rerank_ms = max(2, int((time.perf_counter() - tr0) * 1000)) if use_rerank else 0
        total_ms = max(vec_ms + graph_ms + rerank_ms, int((time.perf_counter() - t0) * 1000))

        return {
            "query": query,
            "tenant_id": tenant_id,
            "flags_applied": {"graph_recall": use_graph, "fusion_rerank": use_rerank},
            "timings_ms": {"vector": vec_ms, "graph": graph_ms, "rerank": rerank_ms, "total": total_ms},
            "vector_results": vector_results,
            "graph_results": graph_results,
            "fused_results": fused_results,
            "subgraph": subgraph,
        }

    # ---------- Tiered LLM Router ----------
    def route_chat_model(
        self,
        tenant_id: str,
        query: str,
        history_len: int = 0,
        scenario: str = "知识问答",
    ) -> dict[str, Any]:
        tenant = self.get_tenant(tenant_id)
        force_fast = bool(self.feature_flags["force_fast_llm"]["enabled"])
        cloud_cfg = CLOUD_MODES[self.cloud_mode]
        private_only = self.cloud_mode == "private" or (
            self.cloud_mode == "hybrid" and tenant.get("cloud_sensitivity") == "high"
        )

        complex_keywords = ["根因", "为什么", "对比", "多跳", "穿透", "策略", "复盘", "分析", "规划", "运营", "关系", "上限"]
        complexity_score = 0
        if len(query) > 26:
            complexity_score += 1
        if history_len >= 2:
            complexity_score += 1
        if any(k in query for k in complex_keywords):
            complexity_score += 2
        if scenario in ("辅助运营", "关系查询"):
            complexity_score += 2

        models = {m["id"]: m for m in MODEL_CATALOG["chat_models"]}

        if force_fast:
            chosen = models["qwen2.5-14b-fast"]
            reason = "降级开关 force_fast_llm 已开启：强制路由至 L1 轻量快反层保障高并发 SLA"
        elif private_only:
            if complexity_score >= 2:
                chosen = models["qwen2.5-72b-private"]
                reason = f"{cloud_cfg['name']}安全合规策略生效（租户敏感级={tenant['cloud_sensitivity']}）：路由至本地私有旗舰模型"
            else:
                chosen = models["qwen2.5-14b-fast"]
                reason = f"{cloud_cfg['name']}低复杂度单跳请求：路由至本地 L1 轻量模型兼顾成本与合规"
        else:
            if complexity_score >= 3:
                chosen = models["deepseek-r1-reasoning"]
                reason = f"判定为高复杂度推理任务（评分 {complexity_score}/5）：分层路由至 L3 深度推理层"
            elif complexity_score >= 1:
                chosen = models["deepseek-v3-balanced"]
                reason = f"判定为中复杂度综合任务（评分 {complexity_score}/5）：分层路由至 L2 均衡通用层"
            else:
                chosen = models["qwen2.5-14b-fast"]
                reason = f"判定为低复杂度事实查询（评分 {complexity_score}/5）：分层路由至 L1 轻量快反层降本提速"

        return {
            "model": chosen,
            "complexity_score": min(5, complexity_score),
            "reason": reason,
            "cloud_mode": self.cloud_mode,
            "private_enforced": private_only,
            "degraded": force_fast,
        }

    # ---------- Optional External LLM & Grounded Local Synthesizer ----------
    def _stream_external_llm(self, system_prompt: str, user_prompt: str) -> Generator[str, None, None]:
        """Stream real SSE token deltas from an OpenAI-compatible /chat/completions endpoint."""
        cfg = self.external_llm_config
        if not cfg.get("enabled") or not cfg.get("api_key"):
            return
        base_url = str(cfg.get("base_url", "")).strip()
        parsed = urllib.parse.urlparse(base_url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return
        url = base_url.rstrip("/") + "/chat/completions"
        payload = json.dumps(
            {
                "model": cfg.get("model_name") or "gpt-4o-mini",
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": 0.2,
                "stream": True,
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            headers={
                "Content-Type": "application/json",
                "Accept": "text/event-stream",
                "Authorization": f"Bearer {cfg['api_key']}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            for raw_line in resp:
                line = raw_line.decode("utf-8", errors="ignore").strip()
                if not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    chunk = json.loads(data_str)
                    delta = chunk["choices"][0].get("delta", {}).get("content", "")
                    if delta:
                        yield delta
                except (KeyError, ValueError, TypeError):
                    continue

    def _call_external_llm(self, system_prompt: str, user_prompt: str) -> str | None:
        cfg = self.external_llm_config
        if not cfg.get("enabled") or not cfg.get("api_key"):
            return None
        base_url = str(cfg.get("base_url", "")).strip()
        parsed = urllib.parse.urlparse(base_url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return None
        url = base_url.rstrip("/") + "/chat/completions"
        payload = json.dumps(
            {
                "model": cfg.get("model_name") or "gpt-4o-mini",
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": 0.2,
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {cfg['api_key']}"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=18) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return data["choices"][0]["message"]["content"]
        except Exception:
            return None

    def _synthesize_local_answer(
        self,
        tenant: dict[str, Any],
        query: str,
        effective_query: str,
        rewritten: bool,
        retrieval: dict[str, Any],
        max_evidence_chunks: int = 3,
    ) -> str:
        fused = retrieval["fused_results"]
        sub_edges = retrieval["subgraph"]["edges"]
        sub_comms = retrieval["subgraph"]["communities"]

        lines: list[str] = []
        if rewritten:
            lines.append(f"> 已结合上文语义完成多轮意图改写：`{effective_query}`\n")
        if fused and fused[0]["final_score"] >= 0.08:
            lines.append(f"基于 **{tenant['name']}** 隔离知识库与混合检索结果，针对您的问题梳理核心结论如下：\n")
            for idx, item in enumerate(fused[:max_evidence_chunks], start=1):
                if item["final_score"] < 0.06 and idx > 1:
                    continue
                lines.append(f"**{idx}. 来自《{item['doc_title']}》** `[{idx}]`")
                lines.append(f"{item['content']}\n")
            if sub_edges and retrieval["flags_applied"]["graph_recall"]:
                lines.append("**知识图谱关联路径（Personalized PageRank 推理证据）：**")
                for e in sub_edges[:4]:
                    lines.append(f"- `{e['source']}` —*{e['relation']}*→ `{e['target']}`")
            if sub_comms and retrieval["flags_applied"]["graph_recall"]:
                lines.append(f"\n**社区全局摘要（{sub_comms[0]['title']}）：** {sub_comms[0]['summary']}")
        else:
            lines.append(
                f"在当前租户 **{tenant['name']}** 的隔离索引中未检索到与「{query}」高度匹配的知识片段（已严格执行多租户数据隔离，不会跨租户泄露信息）。\n"
            )
            lines.append("建议操作：\n1. 前往 **作业平台 → 异步任务** 上传相关文档并自动构图；\n2. 或在顶部切换至对应的业务租户再试。")
        return "\n".join(lines)

    def answer_query(
        self,
        tenant_id: str,
        role: str,
        query: str,
        history: list[dict[str, str]] | None = None,
        scenario: str = "知识问答",
    ) -> dict[str, Any]:
        history = history or []
        tenant = self.get_tenant(tenant_id)
        trace_id = f"tr-{uuid.uuid4().hex[:8]}"
        spans: list[dict[str, Any]] = [
            {
                "name": "API网关鉴权 & 租户路由",
                "duration_ms": 8,
                "status": "ok",
                "detail": f"X-Tenant-Id={tenant_id} · 角色={ROLES_MATRIX.get(role, {}).get('name', role)}",
            }
        ]

        # Multi-turn query rewrite
        effective_query = query
        rewritten = False
        if history and len(query) < 22:
            last_user = next((m["content"] for m in reversed(history) if m.get("role") == "user"), "")
            if last_user and last_user != query:
                effective_query = f"{last_user} {query}"
                rewritten = True

        # Semantic cache check (per-tenant LRU+TTL cosine vector cache)
        norm_key = re.sub(r"\s+", "", effective_query.lower())
        vec_idx = self.vector_indexes[tenant_id]
        q_vec = vec_idx.embed_texts([effective_query])[0] if vec_idx.dimension > 0 else np.zeros(0)
        use_cache = bool(self.feature_flags["enable_semantic_cache"]["enabled"]) and len(history) == 0

        if use_cache:
            cached, sim_hit = self.semantic_cache.get(tenant_id, norm_key, q_vec)
            if cached is not None:
                spans.append(
                    {
                        "name": "租户语义缓存命中",
                        "duration_ms": 11,
                        "status": "hit",
                        "detail": f"LRU+TTL {tenant['quota']['cache_namespace']} · 相似度 {sim_hit:.2f} · 0 Token 消耗",
                    }
                )
                trace = {
                    "trace_id": trace_id,
                    "timestamp": time.strftime("%H:%M:%S"),
                    "tenant_id": tenant_id,
                    "role": role,
                    "scenario": scenario,
                    "query": query,
                    "model_used": cached["routing"]["model"]["name"],
                    "model_tier": cached["routing"]["model"]["tier"],
                    "cache_hit": True,
                    "total_ms": 19,
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "cost_cny": 0.0,
                    "status": "ok",
                    "spans": spans,
                }
                self.record_trace(trace)
                cached["trace_id"] = trace_id
                cached["cache_hit"] = True
                cached["total_ms"] = 19
                cached["cost_cny"] = 0.0
                cached["spans"] = spans
                return cached

        spans.append(
            {
                "name": "租户语义缓存检查",
                "duration_ms": 5,
                "status": "miss" if self.feature_flags["enable_semantic_cache"]["enabled"] else "skipped",
                "detail": (
                    f"LRU+TTL {tenant['quota']['cache_namespace']} 未命中"
                    if self.feature_flags["enable_semantic_cache"]["enabled"]
                    else "语义缓存开关已关闭"
                ),
            }
        )

        retrieval = self.retrieve(tenant_id, effective_query, top_k=4)
        spans.append(
            {
                "name": "向量 + BM25 混合召回",
                "duration_ms": retrieval["timings_ms"]["vector"],
                "status": "ok",
                "detail": f"索引 {tenant['quota']['index_namespace']} ({vec_idx.dimension}D LSA + BM25)",
            }
        )
        if retrieval["flags_applied"]["graph_recall"]:
            spans.append(
                {
                    "name": "图谱召回 (PPR + Louvain社区)",
                    "duration_ms": retrieval["timings_ms"]["graph"],
                    "status": "ok",
                    "detail": f"图空间 {tenant['quota']['graph_namespace']} · 命中 {len(retrieval['subgraph']['nodes'])} 实体 / {len(retrieval['subgraph']['edges'])} 关系",
                }
            )
        else:
            spans.append(
                {
                    "name": "图谱召回 (已降级跳过)",
                    "duration_ms": 0,
                    "status": "degraded",
                    "detail": "降级开关 enable_graph_recall=OFF，降级为纯 BM25+向量检索",
                }
            )

        if retrieval["flags_applied"]["fusion_rerank"]:
            spans.append(
                {
                    "name": "融合精排 (RRF + 多特征重排)",
                    "duration_ms": retrieval["timings_ms"]["rerank"],
                    "status": "ok",
                    "detail": f"输出 Top-{len(retrieval['fused_results'])} 高置信证据",
                }
            )
        else:
            spans.append(
                {
                    "name": "融合精排 (已关闭)",
                    "duration_ms": 0,
                    "status": "degraded",
                    "detail": "降级开关 enable_rerank=OFF，直接按粗排分数截断",
                }
            )

        routing = self.route_chat_model(tenant_id, effective_query, len(history), scenario)
        model = routing["model"]
        fused = retrieval["fused_results"]
        sub_edges = retrieval["subgraph"]["edges"]

        context_text = "\n".join(f"[{i+1}] 《{c['doc_title']}》：{c['content']}" for i, c in enumerate(fused))
        graph_text = "\n".join(f"- ({e['source']}) --[{e['relation']}]--> ({e['target']})" for e in sub_edges[:6])

        ext_answer = self._call_external_llm(
            system_prompt=(
                f"你是企业级 GraphRAG 智能知识助手，当前服务租户为「{tenant['name']}」。"
                "请严格依据提供的文档片段和知识图谱三元组回答，并在关键结论后使用 [1]、[2] 标注引用来源。"
            ),
            user_prompt=f"用户问题：{query}\n\n检索证据：\n{context_text}\n\n知识图谱关联：\n{graph_text}",
        )

        if ext_answer:
            answer = ext_answer
            llm_source = "external_api"
        else:
            llm_source = "local_synthesizer"
            max_chunks = 1 if routing["degraded"] else 3
            answer = self._synthesize_local_answer(
                tenant=tenant,
                query=query,
                effective_query=effective_query,
                rewritten=rewritten,
                retrieval=retrieval,
                max_evidence_chunks=max_chunks,
            )

        gen_ms = int(model["avg_latency_ms"] * 0.42)
        prompt_tokens = 300 + sum(len(c["content"]) for c in fused) + len(sub_edges) * 18
        completion_tokens = max(80, len(answer))
        cost_cny = round(((prompt_tokens + completion_tokens) / 1000.0) * model["cost_per_1k_tokens"], 5)

        spans.append(
            {
                "name": f"对话LLM生成 ({model['tier']})",
                "duration_ms": gen_ms,
                "status": "ok",
                "detail": f"{model['name']} · {prompt_tokens + completion_tokens} tokens · ¥{cost_cny:.4f}",
            }
        )
        total_ms = sum(s["duration_ms"] for s in spans)

        trace = {
            "trace_id": trace_id,
            "timestamp": time.strftime("%H:%M:%S"),
            "tenant_id": tenant_id,
            "role": role,
            "scenario": scenario,
            "query": query,
            "model_used": model["name"],
            "model_tier": model["tier"],
            "cache_hit": False,
            "total_ms": total_ms,
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "cost_cny": cost_cny,
            "status": "ok",
            "spans": spans,
        }
        self.record_trace(trace)

        result = {
            "trace_id": trace_id,
            "tenant_id": tenant_id,
            "query": query,
            "effective_query": effective_query,
            "rewritten": rewritten,
            "answer": answer,
            "llm_source": llm_source,
            "cache_hit": False,
            "total_ms": total_ms,
            "tokens": {"prompt": prompt_tokens, "completion": completion_tokens, "total": prompt_tokens + completion_tokens},
            "cost_cny": cost_cny,
            "routing": routing,
            "citations": [
                {
                    "index": idx + 1,
                    "chunk_id": c["chunk_id"],
                    "doc_id": c["doc_id"],
                    "doc_title": c["doc_title"],
                    "content": c["content"],
                    "vector_score": c["vector_score"],
                    "bm25_score": c.get("bm25_score", 0.0),
                    "graph_score": c["graph_score"],
                    "final_score": c["final_score"],
                    "source_tag": c["source_tag"],
                }
                for idx, c in enumerate(fused)
            ],
            "subgraph": retrieval["subgraph"],
            "flags_applied": retrieval["flags_applied"],
            "spans": spans,
        }

        if use_cache:
            self.semantic_cache.put(tenant_id, norm_key, q_vec, result)

        return result

    def stream_answer_events(
        self,
        tenant_id: str,
        role: str,
        query: str,
        history: list[dict[str, str]] | None = None,
        scenario: str = "知识问答",
    ) -> Generator[str, None, None]:
        """Yield SSE events: meta -> delta chunks -> done.

        When an external OpenAI-compatible LLM is configured, tokens are streamed directly
        from the upstream provider via HTTP SSE. Otherwise falls back to grounded local synthesis.
        """
        history = history or []
        tenant = self.get_tenant(tenant_id)
        cfg = self.external_llm_config
        can_stream_external = bool(cfg.get("enabled") and cfg.get("api_key"))

        # Check cache first when streaming external LLM so cache hits still return instantly
        effective_query = query
        rewritten = False
        if history and len(query) < 22:
            last_user = next((m["content"] for m in reversed(history) if m.get("role") == "user"), "")
            if last_user and last_user != query:
                effective_query = f"{last_user} {query}"
                rewritten = True

        norm_key = re.sub(r"\s+", "", effective_query.lower())
        vec_idx = self.vector_indexes[tenant_id]
        q_vec = vec_idx.embed_texts([effective_query])[0] if vec_idx.dimension > 0 else np.zeros(0)
        use_cache = bool(self.feature_flags["enable_semantic_cache"]["enabled"]) and len(history) == 0

        if can_stream_external and not (use_cache and self.semantic_cache.get(tenant_id, norm_key, q_vec)[0] is not None):
            t0 = time.perf_counter()
            trace_id = f"tr-{uuid.uuid4().hex[:8]}"
            retrieval = self.retrieve(tenant_id, effective_query, top_k=4)
            routing = self.route_chat_model(tenant_id, effective_query, len(history), scenario)
            model = routing["model"]
            fused = retrieval["fused_results"]
            sub_edges = retrieval["subgraph"]["edges"]
            context_text = "\n".join(f"[{i+1}] 《{c['doc_title']}》：{c['content']}" for i, c in enumerate(fused))
            graph_text = "\n".join(f"- ({e['source']}) --[{e['relation']}]--> ({e['target']})" for e in sub_edges[:6])
            sys_prompt = (
                f"你是企业级 GraphRAG 智能知识助手，当前服务租户为「{tenant['name']}」。"
                "请严格依据提供的文档片段和知识图谱三元组回答，并在关键结论后使用 [1]、[2] 标注引用来源。"
            )
            usr_prompt = f"用户问题：{query}\n\n检索证据：\n{context_text}\n\n知识图谱关联：\n{graph_text}"

            spans: list[dict[str, Any]] = [
                {"name": "API网关鉴权 & 租户路由", "duration_ms": 8, "status": "ok", "detail": f"X-Tenant-Id={tenant_id}"},
                {"name": "向量 + BM25 混合召回", "duration_ms": retrieval["timings_ms"]["vector"], "status": "ok", "detail": f"{vec_idx.dimension}D LSA + BM25"},
                {"name": "图谱召回 (PPR + Louvain社区)", "duration_ms": retrieval["timings_ms"]["graph"], "status": "ok" if retrieval["flags_applied"]["graph_recall"] else "degraded", "detail": f"命中 {len(retrieval['subgraph']['nodes'])} 实体"},
                {"name": "融合精排 (RRF + 多特征重排)", "duration_ms": retrieval["timings_ms"]["rerank"], "status": "ok" if retrieval["flags_applied"]["fusion_rerank"] else "degraded", "detail": f"Top-{len(fused)} 证据"},
            ]
            meta_payload = {
                "trace_id": trace_id,
                "tenant_id": tenant_id,
                "query": query,
                "effective_query": effective_query,
                "rewritten": rewritten,
                "llm_source": "external_api_stream",
                "cache_hit": False,
                "total_ms": retrieval["timings_ms"]["total"],
                "tokens": {"prompt": 0, "completion": 0, "total": 0},
                "cost_cny": 0.0,
                "routing": routing,
                "citations": [
                    {
                        "index": idx + 1,
                        "chunk_id": c["chunk_id"],
                        "doc_id": c["doc_id"],
                        "doc_title": c["doc_title"],
                        "content": c["content"],
                        "vector_score": c["vector_score"],
                        "bm25_score": c.get("bm25_score", 0.0),
                        "graph_score": c["graph_score"],
                        "final_score": c["final_score"],
                        "source_tag": c["source_tag"],
                    }
                    for idx, c in enumerate(fused)
                ],
                "subgraph": retrieval["subgraph"],
                "flags_applied": retrieval["flags_applied"],
                "spans": spans,
            }
            yield f"event: meta\ndata: {json.dumps(meta_payload, ensure_ascii=False)}\n\n"

            assembled_parts: list[str] = []
            try:
                for token in self._stream_external_llm(sys_prompt, usr_prompt):
                    assembled_parts.append(token)
                    yield f"event: delta\ndata: {json.dumps({'text': token}, ensure_ascii=False)}\n\n"
            except Exception:
                assembled_parts = []

            if assembled_parts:
                full_answer = "".join(assembled_parts)
                gen_ms = max(20, int((time.perf_counter() - t0) * 1000) - retrieval["timings_ms"]["total"])
                prompt_tok = 300 + sum(len(c["content"]) for c in fused) + len(sub_edges) * 18
                comp_tok = max(1, len(full_answer))
                cost_cny = round(((prompt_tok + comp_tok) / 1000.0) * model["cost_per_1k_tokens"], 5)
                spans.append({"name": "外部LLM流式生成 (Upstream SSE)", "duration_ms": gen_ms, "status": "ok", "detail": f"{cfg.get('model_name')} · {prompt_tok + comp_tok} tokens"})
                total_ms = sum(s["duration_ms"] for s in spans)
                trace = {
                    "trace_id": trace_id,
                    "timestamp": time.strftime("%H:%M:%S"),
                    "tenant_id": tenant_id,
                    "role": role,
                    "scenario": scenario,
                    "query": query,
                    "model_used": str(cfg.get("model_name") or model["name"]),
                    "model_tier": "External SSE Stream",
                    "cache_hit": False,
                    "total_ms": total_ms,
                    "prompt_tokens": prompt_tok,
                    "completion_tokens": comp_tok,
                    "cost_cny": cost_cny,
                    "status": "ok",
                    "spans": spans,
                }
                self.record_trace(trace)
                if use_cache:
                    self.semantic_cache.put(
                        tenant_id,
                        norm_key,
                        q_vec,
                        {**meta_payload, "answer": full_answer, "total_ms": total_ms, "cost_cny": cost_cny, "tokens": {"prompt": prompt_tok, "completion": comp_tok, "total": prompt_tok + comp_tok}, "spans": spans},
                    )
                yield f"event: done\ndata: {json.dumps({'trace_id': trace_id, 'total_ms': total_ms}, ensure_ascii=False)}\n\n"
                return

        # Default / fallback: grounded local synthesis streamed as SSE chunks
        res = self.answer_query(tenant_id, role, query, history, scenario)
        meta_payload = {k: v for k, v in res.items() if k != "answer"}
        yield f"event: meta\ndata: {json.dumps(meta_payload, ensure_ascii=False)}\n\n"

        answer = res["answer"]
        step = 18
        for i in range(0, len(answer), step):
            chunk = answer[i : i + step]
            yield f"event: delta\ndata: {json.dumps({'text': chunk}, ensure_ascii=False)}\n\n"
            time.sleep(0.02)

        yield f"event: done\ndata: {json.dumps({'trace_id': res['trace_id'], 'total_ms': res['total_ms']}, ensure_ascii=False)}\n\n"

    # ---------- Graph Query, Extraction & Community Rebuild ----------
    def query_graph_relation(self, tenant_id: str, source: str, target: str = "") -> dict[str, Any]:
        res = self.graph_engines[tenant_id].query_paths(source, target)
        res["tenant_id"] = tenant_id
        return res

    def extract_entities_and_relations(self, tenant_id: str, text: str, title: str = "在线文本片段") -> dict[str, Any]:
        return self.graph_engines[tenant_id].extract_entities_and_relations(text, title)

    def commit_extracted_graph(self, tenant_id: str, title: str, extracted: dict[str, Any], doc_id: str = "") -> tuple[int, int]:
        tenant = self.get_tenant(tenant_id)
        existing_node_ids = {n["id"] for n in tenant["graph"]["nodes"]}
        added_nodes = 0
        for ent in extracted["entities"]:
            if ent["id"] not in existing_node_ids:
                tenant["graph"]["nodes"].append(
                    {
                        "id": ent["id"],
                        "type": ent["type"],
                        "community": "待聚类",
                        "summary": f"从《{title}》抽取的{ent['type']}节点",
                        "doc_ids": [doc_id] if doc_id else [],
                    }
                )
                existing_node_ids.add(ent["id"])
                added_nodes += 1
            elif doc_id:
                for n in tenant["graph"]["nodes"]:
                    if n["id"] == ent["id"] and doc_id not in n.setdefault("doc_ids", []):
                        n["doc_ids"].append(doc_id)

        existing_edge_keys = {(e["source"], e["target"]) for e in tenant["graph"]["edges"]}
        added_edges = 0
        for edge in extracted["edges"]:
            if (edge["source"], edge["target"]) not in existing_edge_keys:
                tenant["graph"]["edges"].append(edge)
                existing_edge_keys.add((edge["source"], edge["target"]))
                added_edges += 1

        # Re-run real Louvain community detection & persist to SQLite
        graph_eng = self.graph_engines[tenant_id]
        graph_eng.rebuild(tenant["graph"])
        graph_eng.rebuild_louvain_communities()
        self.store.save_graph_state(tenant_id, tenant["graph"])
        self.semantic_cache.clear_tenant(tenant_id)
        return added_nodes, added_edges

    def delete_document(self, tenant_id: str, doc_id: str) -> dict[str, Any]:
        """Delete a document from a tenant, prune orphaned graph nodes, rebuild indexes & Louvain communities."""
        with self._state_lock:
            tenant = self.get_tenant(tenant_id)
            before = len(tenant["documents"])
            tenant["documents"] = [d for d in tenant["documents"] if d["id"] != doc_id]
            if len(tenant["documents"]) == before:
                raise KeyError(doc_id)
            self.store.delete_document(tenant_id, doc_id)

            # Remove doc_id provenance from graph nodes; drop nodes orphaned from all docs
            kept_nodes: list[dict[str, Any]] = []
            removed_node_ids: set[str] = set()
            for node in tenant["graph"]["nodes"]:
                doc_ids = [d for d in node.get("doc_ids", []) if d != doc_id]
                if len(node.get("doc_ids", [])) > 0 and len(doc_ids) == 0:
                    removed_node_ids.add(node["id"])
                else:
                    node["doc_ids"] = doc_ids
                    kept_nodes.append(node)
            kept_edges = [
                e for e in tenant["graph"]["edges"]
                if e["source"] not in removed_node_ids and e["target"] not in removed_node_ids
            ]
            tenant["graph"]["nodes"] = kept_nodes
            tenant["graph"]["edges"] = kept_edges

            self._rebuild_tenant_indexes(tenant_id, tenant)
            self.graph_engines[tenant_id].rebuild_louvain_communities()
            self.store.save_graph_state(tenant_id, tenant["graph"])
            self.semantic_cache.clear_tenant(tenant_id)

            return {
                "ok": True,
                "deleted_doc_id": doc_id,
                "removed_orphan_nodes": len(removed_node_ids),
                "remaining_docs": len(tenant["documents"]),
                "remaining_nodes": len(tenant["graph"]["nodes"]),
            }

    # ---------- Embedding Lab (Real LSA Dense Vectors) ----------
    def compute_embedding_pair(self, tenant_id: str, text_a: str, text_b: str) -> dict[str, Any]:
        vec_idx = self.vector_indexes[tenant_id]
        embs = vec_idx.embed_texts([text_a, text_b])
        va = embs[0]
        vb = embs[1]
        sim = float(np.dot(va, vb)) if va.size > 0 and vb.size > 0 else 0.0
        # Also report jieba token overlap
        ta = jieba_tokenize(text_a)
        tb = jieba_tokenize(text_b)
        return {
            "model": {
                **MODEL_CATALOG["embedding_model"],
                "dimension": vec_idx.dimension,
            },
            "similarity": round(max(0.0, min(1.0, sim)), 4),
            "vector_a_preview": [round(float(x), 4) for x in va[:12]],
            "vector_b_preview": [round(float(x), 4) for x in vb[:12]],
            "tokens_a": len(ta),
            "tokens_b": len(tb),
        }

    # ---------- Async Document Ingestion Pipeline (Supports Real File Upload) ----------
    def create_ingest_task_record(self, tenant_id: str, title: str, category: str) -> dict[str, Any]:
        task_id = f"job-{time.strftime('%H%M%S')}-{uuid.uuid4().hex[:4]}"
        task = {
            "task_id": task_id,
            "tenant_id": tenant_id,
            "doc_title": title,
            "category": category,
            "status": "queued",
            "current_stage": "等待调度",
            "progress": 5,
            "created_at": time.strftime("%H:%M:%S"),
            "stages": [
                {"name": "解析 (Parse)", "status": "pending", "duration_ms": 0, "detail": "待执行"},
                {"name": "切片 (Chunk)", "status": "pending", "duration_ms": 0, "detail": "待执行"},
                {"name": "向量化 (Embed)", "status": "pending", "duration_ms": 0, "detail": "待执行"},
                {"name": "构图 (Graph Build)", "status": "pending", "duration_ms": 0, "detail": "待执行"},
            ],
            "summary": None,
        }
        self.async_tasks.insert(0, task)
        self.store.save_task(task)
        return task

    def _execute_parse_sync(self, content: str | None, filename: str | None, raw_bytes: bytes | None) -> str:
        if raw_bytes is not None and filename:
            return parse_uploaded_file(filename, raw_bytes)
        return (content or "").strip()

    def _execute_index_sync(self, tenant_id: str, doc_id: str, title: str, category: str, parsed_text: str, chunk_texts: list[str]) -> tuple[dict[str, Any], dict[str, Any], int]:
        extracted = self.extract_entities_and_relations(tenant_id, parsed_text, title)
        ent_names = [e["id"] for e in extracted["entities"]]
        new_doc = {
            "id": doc_id,
            "title": title,
            "category": category,
            "updated_at": time.strftime("%Y-%m-%d"),
            "chunks": [
                {
                    "id": f"c-{doc_id}-{idx+1}",
                    "doc_id": doc_id,
                    "doc_title": title,
                    "content": ct,
                    "entities": [en for en in ent_names if en in ct][:6] or ent_names[:4],
                }
                for idx, ct in enumerate(chunk_texts)
            ],
        }
        with self._state_lock:
            tenant = self.get_tenant(tenant_id)
            tenant["documents"].insert(0, new_doc)
            self.store.upsert_document(tenant_id, new_doc)
            self._rebuild_tenant_indexes(tenant_id, tenant)
            vec_dim = self.vector_indexes[tenant_id].dimension
        return extracted, new_doc, vec_dim

    def _execute_graph_commit_sync(self, tenant_id: str, title: str, extracted: dict[str, Any], doc_id: str) -> tuple[int, int]:
        with self._state_lock:
            return self.commit_extracted_graph(tenant_id, title, extracted, doc_id=doc_id)

    async def run_ingest_task(
        self,
        task_id: str,
        tenant_id: str,
        title: str,
        category: str,
        content: str | None = None,
        filename: str | None = None,
        raw_bytes: bytes | None = None,
    ) -> None:
        task = next((t for t in self.async_tasks if t["task_id"] == task_id), None)
        if not task:
            return
        tenant = self.get_tenant(tenant_id)
        doc_id = f"doc-{uuid.uuid4().hex[:6]}"

        try:
            # Stage 1: Real Parse (offloaded off event loop)
            task["status"] = "running"
            task["current_stage"] = "解析 (Parse)"
            task["stages"][0]["status"] = "running"
            self.store.save_task(task)
            t_s = time.perf_counter()
            parsed_text = await asyncio.to_thread(self._execute_parse_sync, content, filename, raw_bytes)
            if not parsed_text:
                raise ValueError("文档内容为空，无法继续切片与向量化")
            p_ms = max(12, int((time.perf_counter() - t_s) * 1000))
            await asyncio.sleep(0.20)
            task["stages"][0].update({"status": "done", "duration_ms": p_ms, "detail": f"提取有效文本 {len(parsed_text)} 字符"})
            task["progress"] = 25
            self.store.save_task(task)

            # Stage 2: Real Overlap Semantic Chunking
            task["current_stage"] = "切片 (Chunk)"
            task["stages"][1]["status"] = "running"
            self.store.save_task(task)
            t_s = time.perf_counter()
            chunk_texts = await asyncio.to_thread(semantic_chunk_text, parsed_text, 260, 45)
            c_ms = max(8, int((time.perf_counter() - t_s) * 1000))
            await asyncio.sleep(0.18)
            task["stages"][1].update({"status": "done", "duration_ms": c_ms, "detail": f"滑窗重叠切分生成 {len(chunk_texts)} 个知识切片"})
            task["progress"] = 50
            self.store.save_task(task)

            # Stage 3: Entity extraction + Real Vector & BM25 Index Rebuild
            task["current_stage"] = "向量化 (Embed)"
            task["stages"][2]["status"] = "running"
            self.store.save_task(task)
            t_s = time.perf_counter()
            extracted, new_doc, vec_dim = await asyncio.to_thread(
                self._execute_index_sync, tenant_id, doc_id, title, category, parsed_text, chunk_texts
            )
            ent_names = [e["id"] for e in extracted["entities"]]
            e_ms = max(16, int((time.perf_counter() - t_s) * 1000))
            await asyncio.sleep(0.18)
            task["stages"][2].update(
                {
                    "status": "done",
                    "duration_ms": e_ms,
                    "detail": f"已重建 BM25 + {vec_dim}D LSA 向量索引 ({tenant['quota']['index_namespace']})",
                }
            )
            task["progress"] = 75
            self.store.save_task(task)

            # Stage 4: Graph Build + Real Louvain Community Detection
            task["current_stage"] = "构图 (Graph Build)"
            task["stages"][3]["status"] = "running"
            self.store.save_task(task)
            t_s = time.perf_counter()
            added_nodes, added_edges = await asyncio.to_thread(
                self._execute_graph_commit_sync, tenant_id, title, extracted, doc_id
            )
            g_ms = max(20, int((time.perf_counter() - t_s) * 1000))
            await asyncio.sleep(0.25)
            task["stages"][3].update(
                {
                    "status": "done",
                    "duration_ms": g_ms,
                    "detail": f"新增 {added_nodes} 实体 / {added_edges} 关系，已运行 Louvain 社区重聚类",
                }
            )
            task["progress"] = 100
            task["status"] = "completed"
            task["current_stage"] = "构图完成"
            task["summary"] = {"chunks": len(new_doc["chunks"]), "entities": len(ent_names), "edges": len(extracted["edges"])}
            self.store.save_task(task)

            total_ms = p_ms + c_ms + e_ms + g_ms
            self.record_trace(
                {
                    "trace_id": f"tr-{uuid.uuid4().hex[:8]}",
                    "timestamp": time.strftime("%H:%M:%S"),
                    "tenant_id": tenant_id,
                    "role": "tenant_admin",
                    "scenario": "异步构图",
                    "query": f"入库文档：{title}",
                    "model_used": MODEL_CATALOG["extraction_model"]["name"],
                    "model_tier": "抽取LLM · 构图/摘要",
                    "cache_hit": False,
                    "total_ms": total_ms,
                    "prompt_tokens": len(parsed_text) * 2 + 120,
                    "completion_tokens": 180 + added_nodes * 24,
                    "cost_cny": round(((len(parsed_text) * 2 + 300) / 1000.0) * 0.0025, 5),
                    "status": "ok",
                    "spans": [
                        {"name": s["name"], "duration_ms": s["duration_ms"], "status": "ok", "detail": s["detail"]}
                        for s in task["stages"]
                    ],
                }
            )
        except Exception as exc:
            task["status"] = "failed"
            task["current_stage"] = "处理失败"
            for s in task["stages"]:
                if s["status"] == "running":
                    s["status"] = "failed"
                    s["detail"] = str(exc)
            self.store.save_task(task)

    # ---------- 4-Tier Real Evaluation & Baseline Management ----------
    def run_evaluation(self, tenant_id: str) -> dict[str, Any]:
        tenant = self.get_tenant(tenant_id)
        flags_snap = {k: bool(v["enabled"]) for k, v in self.feature_flags.items()}
        report = run_benchmark_evaluation(
            tenant=tenant,
            retrieve_fn=self.retrieve,
            route_fn=self.route_chat_model,
            synthesize_fn=self._synthesize_local_answer,
            vec_index=self.vector_indexes[tenant_id],
            flags_snapshot=flags_snap,
            cloud_mode=self.cloud_mode,
        )
        self.eval_history.insert(0, report)
        self.store.save_eval_run(report)
        return report

    def promote_eval_baseline(self, tenant_id: str, run_id: str) -> dict[str, Any]:
        tenant = self.get_tenant(tenant_id)
        run = next((r for r in self.eval_history if r["run_id"] == run_id and r["tenant_id"] == tenant_id), None)
        if not run:
            raise ValueError(f"未找到评测记录 {run_id}")
        new_baseline = {
            "version": f"promoted-{run_id} ({time.strftime('%Y-%m-%d %H:%M')})",
            **run["current"],
        }
        tenant["eval_baseline"] = new_baseline
        self.store.save_tenant_meta(tenant)
        return new_baseline

    # ---------- Operations Assistant (辅助运营) ----------
    def generate_ops_report(self, tenant_id: str, focus: str = "综合运营周报") -> dict[str, Any]:
        tenant = self.get_tenant(tenant_id)
        m = tenant["ops_metrics"]
        t_traces = [t for t in self.traces if t["tenant_id"] == tenant_id]
        latencies = [t["total_ms"] for t in t_traces]
        avg_trace_ms = int(np.mean(latencies)) if latencies else m["avg_latency_ms"]
        p50_ms = int(np.percentile(latencies, 50)) if latencies else int(m["avg_latency_ms"] * 0.85)
        p95_ms = int(np.percentile(latencies, 95)) if latencies else int(m["avg_latency_ms"] * 1.45)
        live_cache_hits = sum(1 for t in t_traces if t.get("cache_hit"))
        live_cache_rate = (live_cache_hits / len(t_traces)) if t_traces else m["cache_hit_rate"]

        # Real per-model breakdown from persisted traces
        model_stats: dict[str, dict[str, Any]] = {}
        total_trace_cost = 0.0
        for tr in t_traces:
            key = tr["model_used"]
            row = model_stats.setdefault(key, {"tier": tr["model_tier"], "calls": 0, "tokens": 0, "cost": 0.0})
            row["calls"] += 1
            row["tokens"] += tr["prompt_tokens"] + tr["completion_tokens"]
            row["cost"] += float(tr.get("cost_cny", 0.0))
            total_trace_cost += float(tr.get("cost_cny", 0.0))

        # Real low-degree sparse graph entities (degree <= 1) needing richer documentation
        graph_eng = self.graph_engines[tenant_id]
        sparse_entities = sorted(
            [(nid, graph_eng.G.degree(nid)) for nid in graph_eng.G.nodes()],
            key=lambda x: x[1],
        )
        sparse_list = [nid for nid, deg in sparse_entities if deg <= 1][:6]

        routing = self.route_chat_model(tenant_id, f"生成{focus}与知识盲区运营分析", 0, "辅助运营")
        budget_pct = round((tenant["quota"]["spent_cny"] / tenant["quota"]["monthly_budget_cny"]) * 100, 1)
        total_chunks = sum(len(d["chunks"]) for d in tenant["documents"])

        gaps_md = "\n".join(
            f"- **未命中问题**：{g['question']}（近 7 日未命中 `{g['miss_count']}` 次，责任方：`{g['suggested_owner']}`）"
            for g in m["knowledge_gaps"]
        )
        hot_md = "\n".join(
            f"- **{h['topic']}**：累计咨询 `{h['count']}` 次（环比 `{h['trend']}`）"
            for h in m["hot_topics"]
        )

        if "盲区" in focus:
            sparse_md = (
                "\n".join(f"- `{eid}`（图谱连接度 ≤ 1，建议补充跨模块关联文档）" for eid in sparse_list)
                if sparse_list
                else "- 当前图谱节点连接度均衡，暂无孤立实体。"
            )
            doc_audit_md = "\n".join(
                f"- 《{d['title']}》：`{len(d['chunks'])}` 切片 · 分类 `{d['category']}` · 更新于 `{d['updated_at']}`"
                for d in tenant["documents"][:6]
            )
            report_md = (
                f"### {tenant['name']} · 知识盲区补全清单\n\n"
                f"**1. 高频未命中问题优先级**\n{gaps_md}\n\n"
                f"**2. 低连接度图谱实体（稀疏节点识别）**\n{sparse_md}\n\n"
                f"**3. 现有文档覆盖审计（共 `{len(tenant['documents'])}` 篇 / `{total_chunks}` 切片）**\n{doc_audit_md}\n\n"
                f"**4. 补全闭环建议**\n"
                f"- 按未命中频次优先上传缺失 SOP / FAQ 文件至作业平台异步流水线，触发 Louvain 社区重聚类。\n"
                f"- 文档补全后立即执行评测平台四层基线回归，验证 Recall@5 与图谱命中率提升。"
            )
        elif "成本" in focus:
            model_lines = "\n".join(
                f"- **{name}**（`{st['tier']}`）：`{st['calls']}` 次调用 · `{st['tokens']:,}` tokens · 实测费用 `¥{st['cost']:.4f}`"
                for name, st in sorted(model_stats.items(), key=lambda kv: kv[1]["cost"], reverse=True)
            ) or "- 暂无实时 Trace 成本明细"
            saved_est = round(total_trace_cost * (live_cache_rate / max(0.05, 1.0 - live_cache_rate)), 4)
            projected_remaining = round(max(0.0, tenant["quota"]["monthly_budget_cny"] - tenant["quota"]["spent_cny"]), 2)
            report_md = (
                f"### {tenant['name']} · 成本优化诊断报告\n\n"
                f"**1. 预算消耗与余量概览**\n"
                f"- 月度预算：`¥{tenant['quota']['spent_cny']:.2f}` / `¥{tenant['quota']['monthly_budget_cny']:.0f}`（已用 `{budget_pct}%`，剩余可用 `¥{projected_remaining:.2f}`）\n"
                f"- 实测窗口缓存命中率：`{live_cache_rate*100:.1f}%`（窗口估算已节省 `¥{saved_est:.4f}`）\n\n"
                f"**2. 按模型档位成本拆解（基于实时 Trace 聚合）**\n{model_lines}\n\n"
                f"**3. 降本增效建议**\n"
                f"- 高频简单事实查询保持路由至 L1 轻量层，复杂多跳推理再升档至 L3 推理层。\n"
                f"- 建议保持 `enable_semantic_cache` 开启，并对 Top 热点咨询语料执行缓存预热。"
            )
        else:
            tier_summary = " · ".join(
                f"{st['tier'].split(' ')[0]}={st['calls']}次" for st in model_stats.values()
            ) or "暂无调用记录"
            report_md = (
                f"### {tenant['name']} · 综合运营周报\n\n"
                f"**1. 核心服务 SLA 与实时水位**\n"
                f"- 日均问答量：`{m['daily_queries']:,}` 次 · 实测延迟：均耗 `{avg_trace_ms}ms` / P50 `{p50_ms}ms` / P95 `{p95_ms}ms`\n"
                f"- 语义缓存命中率：基线 `{m['cache_hit_rate']*100:.1f}%`（近窗口实测 `{live_cache_rate*100:.1f}%`）\n"
                f"- 模型分层流量分布：{tier_summary}\n"
                f"- 知识资产规模：`{len(tenant['documents'])}` 篇文档 · `{total_chunks}` 切片 · `{len(tenant['graph']['nodes'])}` 实体 · `{len(tenant['graph']['edges'])}` 关系 · `{len(tenant['graph']['communities'])}` 社区\n\n"
                f"**2. 业务热点咨询 Top**\n{hot_md}\n\n"
                f"**3. 关键知识盲区与下周行动项**\n{gaps_md}\n\n"
                f"**4. 架构健康建议**\n"
                f"- 当前月度预算已用 `{budget_pct}%`，建议维持分层路由与发版前评测回归门禁。"
            )

        return {
            "tenant_id": tenant_id,
            "focus": focus,
            "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            "routing": routing,
            "metrics": m,
            "budget_pct": budget_pct,
            "live_stats": {
                "trace_count": len(t_traces),
                "avg_ms": avg_trace_ms,
                "p50_ms": p50_ms,
                "p95_ms": p95_ms,
                "cache_hit_rate": round(live_cache_rate, 3),
                "sparse_entities": sparse_list,
            },
            "report_markdown": report_md,
        }
