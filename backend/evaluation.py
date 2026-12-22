"""Real mathematically computed 4-tier evaluation & baseline regression engine."""

from __future__ import annotations

import math
import re
import time
import uuid
from typing import Any

import numpy as np

from retrieval import TenantVectorIndex, jieba_tokenize


def compute_faithfulness(answer: str, citation_texts: list[str]) -> float:
    """Estimate claim-level grounding by measuring content-token support of answer clauses in citations."""
    if not answer.strip() or not citation_texts:
        return 0.0
    evidence_tokens = set(jieba_tokenize(" ".join(citation_texts)))
    # Split answer into meaningful content sentences (skip markdown headers/meta prefixes)
    clauses = [
        c.strip()
        for c in re.split(r"[。！？\n]+", answer)
        if len(c.strip()) >= 10
        and not c.strip().startswith(("基于", "建议操作", "> ", "**知识图谱", "**社区全局"))
    ]
    if not clauses:
        clauses = [answer]
    supported = 0.0
    for cl in clauses:
        toks = set(jieba_tokenize(cl))
        if not toks:
            continue
        overlap = len(toks & evidence_tokens) / len(toks)
        supported += min(1.0, overlap / 0.65)
    return round(min(1.0, supported / len(clauses)), 4)


def compute_answer_relevance(
    query: str,
    answer: str,
    key_facts: list[str],
    vec_index: TenantVectorIndex,
) -> float:
    """Combine key-fact coverage with real dense semantic cosine similarity between query and answer."""
    ans_lower = answer.lower()
    if key_facts:
        hit_facts = sum(1 for f in key_facts if f.lower() in ans_lower)
        fact_cov = hit_facts / len(key_facts)
    else:
        fact_cov = 0.5

    if vec_index.dimension > 0:
        embs = vec_index.embed_texts([query, answer])
        cos_sim = max(0.0, float(np.dot(embs[0], embs[1])))
        # Scale LSA cosine conservatively into [0, 1]
        sem_sim = min(1.0, cos_sim * 1.15)
    else:
        sem_sim = 0.0
    return round(min(1.0, 0.60 * fact_cov + 0.40 * sem_sim), 4)


def compute_ndcg_at_5(fused_results: list[dict[str, Any]], expected_doc: str, expected_chunk: str | None) -> float:
    """Graded NDCG@5: rel=2 for exact expected_chunk, rel=1 for matching expected_doc, rel=0 otherwise."""
    rels: list[int] = []
    for item in fused_results[:5]:
        if expected_chunk and item["chunk_id"] == expected_chunk:
            rels.append(2)
        elif item["doc_id"] == expected_doc:
            rels.append(1)
        else:
            rels.append(0)
    dcg = sum(((2**r) - 1.0) / math.log2(i + 2) for i, r in enumerate(rels))
    ideal_rels = [2, 1] if expected_chunk else [1]
    idcg = sum(((2**r) - 1.0) / math.log2(i + 2) for i, r in enumerate(ideal_rels))
    return round(dcg / idcg, 4) if idcg > 0 else 0.0


def run_benchmark_evaluation(
    tenant: dict[str, Any],
    retrieve_fn: Any,
    route_fn: Any,
    synthesize_fn: Any,
    vec_index: TenantVectorIndex,
    flags_snapshot: dict[str, bool],
    cloud_mode: str,
) -> dict[str, Any]:
    """Execute real 4-tier evaluation (Recall, Ranking, Generation, System) against tenant golden cases."""
    cases = tenant.get("eval_cases", [])
    baseline = tenant["eval_baseline"]
    use_graph = flags_snapshot.get("enable_graph_recall", True)
    force_fast = flags_snapshot.get("force_fast_llm", False)

    case_results: list[dict[str, Any]] = []
    recall_hits = 0
    graph_cov_sum = 0.0
    mrr_sum = 0.0
    ndcg_sum = 0.0
    faith_sum = 0.0
    rel_sum = 0.0
    latencies: list[float] = []
    costs_per_1k: list[float] = []

    for c in cases:
        t0 = time.perf_counter()
        ret = retrieve_fn(tenant["id"], c["query"], top_k=5)
        fused = ret["fused_results"]
        doc_ids = [r["doc_id"] for r in fused]

        hit_rank = (doc_ids.index(c["expected_doc"]) + 1) if c["expected_doc"] in doc_ids else 0
        if hit_rank > 0:
            recall_hits += 1
            mrr_sum += 1.0 / hit_rank
        ndcg = compute_ndcg_at_5(fused, c["expected_doc"], c.get("expected_chunk"))
        ndcg_sum += ndcg

        ret_nodes = {n["id"] for n in ret["subgraph"]["nodes"]}
        exp_ents = c.get("expected_entities", [])
        ent_cov = (len(set(exp_ents) & ret_nodes) / max(1, len(exp_ents))) if (use_graph and exp_ents) else 0.0
        graph_cov_sum += ent_cov

        routing = route_fn(tenant["id"], c["query"], 0, "知识问答")
        model = routing["model"]

        # Synthesize actual answer (force_fast returns concise single-chunk answer, affecting key-fact coverage)
        max_chunks = 1 if force_fast else 3
        answer = synthesize_fn(
            tenant=tenant,
            query=c["query"],
            effective_query=c["query"],
            rewritten=False,
            retrieval=ret,
            max_evidence_chunks=max_chunks,
        )
        citation_texts = [f"{r['doc_title']} {r['content']}" for r in fused[:max_chunks]]
        faith = compute_faithfulness(answer, citation_texts)
        ans_rel = compute_answer_relevance(c["query"], answer, c.get("key_facts", []), vec_index)
        faith_sum += faith
        rel_sum += ans_rel

        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        # Include modeled LLM generation latency alongside real retrieval compute time
        gen_est_ms = int(model["avg_latency_ms"] * 0.42)
        total_case_ms = round(elapsed_ms + gen_est_ms)
        latencies.append(total_case_ms)

        prompt_tok = 280 + sum(len(t) for t in citation_texts) + (len(ret["subgraph"]["edges"]) * 16 if use_graph else 0)
        comp_tok = max(80, len(answer))
        case_cost = ((prompt_tok + comp_tok) / 1000.0) * model["cost_per_1k_tokens"]
        costs_per_1k.append(case_cost * 1000.0)

        case_results.append(
            {
                "id": c["id"],
                "type": c["type"],
                "query": c["query"],
                "hit_rank": hit_rank,
                "top1_score": fused[0]["final_score"] if fused else 0.0,
                "ndcg": ndcg,
                "entity_coverage": round(ent_cov, 2),
                "faithfulness": faith,
                "answer_relevance": ans_rel,
                "latency_ms": total_case_ms,
                "passed": hit_rank in (1, 2) and ans_rel >= 0.45 and (not use_graph or ent_cov >= 0.33),
            }
        )

    n = max(1, len(cases))
    current = {
        "recall_at_5": round(recall_hits / n, 3),
        "graph_hit_rate": round(graph_cov_sum / n, 3),
        "mrr_at_5": round(mrr_sum / n, 3),
        "ndcg_at_5": round(ndcg_sum / n, 3),
        "faithfulness": round(faith_sum / n, 3),
        "answer_relevance": round(rel_sum / n, 3),
        "p95_latency_ms": int(np.percentile(latencies, 95)) if latencies else 0,
        "cost_per_1k_cny": round(float(np.mean(costs_per_1k)), 2) if costs_per_1k else 0.0,
    }

    deltas = {
        k: round(current[k] - float(baseline.get(k, 0.0)), 3)
        for k in (
            "recall_at_5",
            "graph_hit_rate",
            "mrr_at_5",
            "ndcg_at_5",
            "faithfulness",
            "answer_relevance",
            "p95_latency_ms",
            "cost_per_1k_cny",
        )
    }
    # Regression gate: fail if recall, graph hit rate, MRR, or answer relevance drops meaningfully
    gate_passed = (
        deltas["recall_at_5"] >= -0.08
        and deltas["graph_hit_rate"] >= -0.15
        and deltas["mrr_at_5"] >= -0.10
        and deltas["answer_relevance"] >= -0.12
    )

    return {
        "run_id": f"eval-{uuid.uuid4().hex[:6]}",
        "timestamp": time.strftime("%H:%M:%S"),
        "tenant_id": tenant["id"],
        "flags_snapshot": dict(flags_snapshot),
        "cloud_mode": cloud_mode,
        "baseline": dict(baseline),
        "current": current,
        "deltas": deltas,
        "gate_passed": gate_passed,
        "verdict": "基线回归通过 (PASS)" if gate_passed else "检测到质量劣化 (REGRESSION ALERT)",
        "cases": case_results,
    }
