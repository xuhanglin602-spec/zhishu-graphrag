"""SQLite WAL multi-tenant persistent storage and bounded LRU+TTL semantic cache."""

from __future__ import annotations

import copy
import json
import os
import sqlite3
import threading
import time
from collections import OrderedDict
from contextlib import closing
from pathlib import Path
from typing import Any

import numpy as np

from seed_data import DEFAULT_FEATURE_FLAGS, build_initial_tenants, build_initial_traces

try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parents[1] / ".env", override=False)
except ImportError:
    pass

DEFAULT_DB_PATH = Path(__file__).resolve().parent / "data" / "graphrag.db"


class SQLiteStore:
    """Thread-safe SQLite store in WAL mode persisting tenants, docs, graphs, traces, evals & tasks."""

    def __init__(self, db_path: str | Path | None = None) -> None:
        if db_path is not None:
            self.db_path = Path(db_path)
        else:
            env_db_path = os.getenv("GRAPHRAG_DB_PATH", "").strip()
            self.db_path = Path(env_db_path) if env_db_path else DEFAULT_DB_PATH
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_schema()
        self.bootstrap_if_empty()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def _init_schema(self) -> None:
        with self._lock, closing(self._connect()) as conn, conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS tenants (
                    id TEXT PRIMARY KEY,
                    meta_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS documents (
                    id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    category TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    chunks_json TEXT NOT NULL,
                    created_at REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_documents_tenant ON documents(tenant_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS graph_state (
                    tenant_id TEXT PRIMARY KEY,
                    nodes_json TEXT NOT NULL,
                    edges_json TEXT NOT NULL,
                    communities_json TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS traces (
                    trace_id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    payload_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_traces_tenant ON traces(tenant_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS eval_runs (
                    run_id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    payload_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_eval_tenant ON eval_runs(tenant_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS async_tasks (
                    task_id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    payload_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_tasks_tenant ON async_tasks(tenant_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS platform_config (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL
                );
                """
            )

    def bootstrap_if_empty(self) -> None:
        with self._lock, closing(self._connect()) as conn, conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM tenants").fetchone()
            if row and row["cnt"] > 0:
                return
            self._seed_locked(conn)

    def reset_to_seed(self) -> None:
        with self._lock, closing(self._connect()) as conn, conn:
            conn.executescript(
                """
                DELETE FROM documents;
                DELETE FROM graph_state;
                DELETE FROM traces;
                DELETE FROM eval_runs;
                DELETE FROM async_tasks;
                DELETE FROM platform_config;
                DELETE FROM tenants;
                """
            )
            self._seed_locked(conn)

    def _seed_locked(self, conn: sqlite3.Connection) -> None:
        seed_tenants = build_initial_tenants()
        now = time.time()
        for t_id, t_data in seed_tenants.items():
            docs = t_data["documents"]
            graph = t_data["graph"]
            meta = {k: v for k, v in t_data.items() if k not in ("documents", "graph")}
            conn.execute(
                "INSERT INTO tenants (id, meta_json) VALUES (?, ?)",
                (t_id, json.dumps(meta, ensure_ascii=False)),
            )
            for idx, doc in enumerate(docs):
                conn.execute(
                    """
                    INSERT INTO documents (id, tenant_id, title, category, updated_at, chunks_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        doc["id"],
                        t_id,
                        doc["title"],
                        doc["category"],
                        doc["updated_at"],
                        json.dumps(doc["chunks"], ensure_ascii=False),
                        now - idx,
                    ),
                )
            conn.execute(
                """
                INSERT INTO graph_state (tenant_id, nodes_json, edges_json, communities_json)
                VALUES (?, ?, ?, ?)
                """,
                (
                    t_id,
                    json.dumps(graph["nodes"], ensure_ascii=False),
                    json.dumps(graph["edges"], ensure_ascii=False),
                    json.dumps(graph["communities"], ensure_ascii=False),
                ),
            )

        for idx, tr in enumerate(build_initial_traces()):
            conn.execute(
                "INSERT INTO traces (trace_id, tenant_id, created_at, payload_json) VALUES (?, ?, ?, ?)",
                (tr["trace_id"], tr["tenant_id"], now - idx, json.dumps(tr, ensure_ascii=False)),
            )

        seed_task = {
            "task_id": "job-20261221-01",
            "tenant_id": "tenant-star",
            "doc_title": "Prometheus 可观测监控与混合云安全部署手册",
            "category": "运维安全",
            "status": "completed",
            "current_stage": "构图完成",
            "progress": 100,
            "created_at": "13:42:10",
            "stages": [
                {"name": "解析 (Parse)", "status": "done", "duration_ms": 48, "detail": "提取结构化段落 2 节"},
                {"name": "切片 (Chunk)", "status": "done", "duration_ms": 22, "detail": "生成 2 个滑窗语义切片"},
                {"name": "向量化 (Embed)", "status": "done", "duration_ms": 64, "detail": "重建 BM25 + SVD 稠密索引"},
                {"name": "构图 (Graph Build)", "status": "done", "duration_ms": 352, "detail": "NER/RE + Louvain 社区更新完成"},
            ],
            "summary": {"chunks": 2, "entities": 4, "edges": 5},
        }
        conn.execute(
            "INSERT INTO async_tasks (task_id, tenant_id, created_at, payload_json) VALUES (?, ?, ?, ?)",
            (seed_task["task_id"], seed_task["tenant_id"], now, json.dumps(seed_task, ensure_ascii=False)),
        )

        # Platform configs (respect .env / environment variables on initial seed)
        env_cloud = os.getenv("CLOUD_MODE", "hybrid").strip().lower()
        if env_cloud not in ("hybrid", "private", "public"):
            env_cloud = "hybrid"
        env_llm_enabled = os.getenv("EXTERNAL_LLM_ENABLED", "false").strip().lower() in ("1", "true", "yes")
        env_llm_url = os.getenv("EXTERNAL_LLM_BASE_URL", "https://api.openai.com/v1").strip()
        env_llm_model = os.getenv("EXTERNAL_LLM_MODEL", "gpt-4o-mini").strip()
        env_llm_key = os.getenv("EXTERNAL_LLM_API_KEY", "").strip()

        configs = {
            "feature_flags": DEFAULT_FEATURE_FLAGS,
            "cloud_mode": env_cloud,
            "external_llm_config": {
                "enabled": env_llm_enabled,
                "base_url": env_llm_url,
                "api_key": env_llm_key,
                "model_name": env_llm_model,
            },
            "webhook_logs": [
                {
                    "id": "wh-01",
                    "channel": "飞书机器人 · 研发答疑群",
                    "endpoint": "https://open.feishu.cn/open-apis/bot/v2/hook/demo-star",
                    "status": "200 OK",
                    "latency_ms": 84,
                    "timestamp": "13:55:12",
                    "payload_preview": "推送高危检索延迟告警 & 知识盲区日报",
                },
                {
                    "id": "wh-02",
                    "channel": "钉钉运维告警 · 管控中心",
                    "endpoint": "https://oapi.dingtalk.com/robot/send?access_token=demo",
                    "status": "200 OK",
                    "latency_ms": 92,
                    "timestamp": "13:48:04",
                    "payload_preview": "租户 tenant-star 语义缓存命中率 34.2%",
                },
            ],
            "counters": {"total_requests": 128, "rate_limit_blocks": 0, "cache_hits": 24},
        }
        for k, v in configs.items():
            conn.execute(
                "INSERT INTO platform_config (key, value_json) VALUES (?, ?)",
                (k, json.dumps(v, ensure_ascii=False)),
            )

    # ---------- Tenants & Documents ----------
    def load_all_tenants(self) -> dict[str, dict[str, Any]]:
        with self._lock, closing(self._connect()) as conn:
            result: dict[str, dict[str, Any]] = {}
            for row in conn.execute("SELECT id, meta_json FROM tenants").fetchall():
                t_id = row["id"]
                meta = json.loads(row["meta_json"])
                docs = [
                    {
                        "id": d["id"],
                        "title": d["title"],
                        "category": d["category"],
                        "updated_at": d["updated_at"],
                        "chunks": json.loads(d["chunks_json"]),
                    }
                    for d in conn.execute(
                        "SELECT id, title, category, updated_at, chunks_json FROM documents WHERE tenant_id = ? ORDER BY created_at DESC",
                        (t_id,),
                    ).fetchall()
                ]
                g_row = conn.execute(
                    "SELECT nodes_json, edges_json, communities_json FROM graph_state WHERE tenant_id = ?",
                    (t_id,),
                ).fetchone()
                graph = (
                    {
                        "nodes": json.loads(g_row["nodes_json"]),
                        "edges": json.loads(g_row["edges_json"]),
                        "communities": json.loads(g_row["communities_json"]),
                    }
                    if g_row
                    else {"nodes": [], "edges": [], "communities": []}
                )
                meta["documents"] = docs
                meta["graph"] = graph
                result[t_id] = meta
            return result

    def save_tenant_meta(self, tenant: dict[str, Any]) -> None:
        meta = {k: v for k, v in tenant.items() if k not in ("documents", "graph")}
        with self._lock, closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT OR REPLACE INTO tenants (id, meta_json) VALUES (?, ?)",
                (tenant["id"], json.dumps(meta, ensure_ascii=False)),
            )

    def upsert_document(self, tenant_id: str, doc: dict[str, Any]) -> None:
        with self._lock, closing(self._connect()) as conn, conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO documents (id, tenant_id, title, category, updated_at, chunks_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    doc["id"],
                    tenant_id,
                    doc["title"],
                    doc["category"],
                    doc["updated_at"],
                    json.dumps(doc["chunks"], ensure_ascii=False),
                    time.time(),
                ),
            )

    def save_graph_state(self, tenant_id: str, graph: dict[str, Any]) -> None:
        with self._lock, closing(self._connect()) as conn, conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO graph_state (tenant_id, nodes_json, edges_json, communities_json)
                VALUES (?, ?, ?, ?)
                """,
                (
                    tenant_id,
                    json.dumps(graph["nodes"], ensure_ascii=False),
                    json.dumps(graph["edges"], ensure_ascii=False),
                    json.dumps(graph["communities"], ensure_ascii=False),
                ),
            )

    def delete_document(self, tenant_id: str, doc_id: str) -> bool:
        with self._lock, closing(self._connect()) as conn, conn:
            cur = conn.execute(
                "DELETE FROM documents WHERE id = ? AND tenant_id = ?",
                (doc_id, tenant_id),
            )
            return cur.rowcount > 0

    # ---------- Traces, Evals, Async Tasks ----------
    def save_trace(self, trace: dict[str, Any]) -> None:
        with self._lock, closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT OR REPLACE INTO traces (trace_id, tenant_id, created_at, payload_json) VALUES (?, ?, ?, ?)",
                (trace["trace_id"], trace["tenant_id"], time.time(), json.dumps(trace, ensure_ascii=False)),
            )

    def load_traces(self, limit: int = 80) -> list[dict[str, Any]]:
        with self._lock, closing(self._connect()) as conn:
            rows = conn.execute(
                "SELECT payload_json FROM traces ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [json.loads(r["payload_json"]) for r in rows]

    def save_eval_run(self, report: dict[str, Any]) -> None:
        with self._lock, closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT OR REPLACE INTO eval_runs (run_id, tenant_id, created_at, payload_json) VALUES (?, ?, ?, ?)",
                (report["run_id"], report["tenant_id"], time.time(), json.dumps(report, ensure_ascii=False)),
            )

    def load_eval_runs(self, tenant_id: str | None = None, limit: int = 20) -> list[dict[str, Any]]:
        with self._lock, closing(self._connect()) as conn:
            if tenant_id:
                rows = conn.execute(
                    "SELECT payload_json FROM eval_runs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?",
                    (tenant_id, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT payload_json FROM eval_runs ORDER BY created_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()
            return [json.loads(r["payload_json"]) for r in rows]

    def save_task(self, task: dict[str, Any]) -> None:
        with self._lock, closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT OR REPLACE INTO async_tasks (task_id, tenant_id, created_at, payload_json) VALUES (?, ?, ?, ?)",
                (task["task_id"], task["tenant_id"], time.time(), json.dumps(task, ensure_ascii=False)),
            )

    def load_tasks(self, tenant_id: str | None = None, limit: int = 30) -> list[dict[str, Any]]:
        with self._lock, closing(self._connect()) as conn:
            if tenant_id:
                rows = conn.execute(
                    "SELECT payload_json FROM async_tasks WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?",
                    (tenant_id, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT payload_json FROM async_tasks ORDER BY created_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()
            return [json.loads(r["payload_json"]) for r in rows]

    # ---------- Platform Config ----------
    def get_config(self, key: str, default: Any = None) -> Any:
        with self._lock, closing(self._connect()) as conn:
            row = conn.execute("SELECT value_json FROM platform_config WHERE key = ?", (key,)).fetchone()
            return json.loads(row["value_json"]) if row else copy.deepcopy(default)

    def set_config(self, key: str, value: Any) -> None:
        with self._lock, closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT OR REPLACE INTO platform_config (key, value_json) VALUES (?, ?)",
                (key, json.dumps(value, ensure_ascii=False)),
            )


class TenantSemanticCache:
    """Per-tenant isolated bounded LRU + TTL semantic cache using cosine similarity >= threshold."""

    def __init__(self, max_size: int = 128, ttl_seconds: float = 1800.0, sim_threshold: float = 0.93) -> None:
        self.max_size = max_size
        self.ttl_seconds = ttl_seconds
        self.sim_threshold = sim_threshold
        self._lock = threading.RLock()
        self._buckets: dict[str, OrderedDict[str, tuple[np.ndarray, dict[str, Any], float]]] = {}

    def get(self, tenant_id: str, norm_query: str, query_vec: np.ndarray | None = None) -> tuple[dict[str, Any] | None, float]:
        now = time.time()
        with self._lock:
            bucket = self._buckets.get(tenant_id)
            if not bucket:
                return None, 0.0

            # Purge expired entries opportunistically
            expired = [k for k, (_, _, ts) in bucket.items() if now - ts > self.ttl_seconds]
            for k in expired:
                bucket.pop(k, None)

            # 1. Exact normalized match
            if norm_query in bucket:
                vec, payload, _ = bucket[norm_query]
                bucket.move_to_end(norm_query)
                return copy.deepcopy(payload), 1.0

            # 2. Vector semantic similarity match within SAME tenant namespace
            if query_vec is not None and query_vec.size > 0 and float(np.linalg.norm(query_vec)) > 0:
                best_key: str | None = None
                best_sim = 0.0
                for key, (vec, _, _) in bucket.items():
                    if vec.shape == query_vec.shape and float(np.linalg.norm(vec)) > 0:
                        sim = float(np.dot(query_vec, vec))
                        if sim > best_sim:
                            best_sim = sim
                            best_key = key
                if best_key is not None and best_sim >= self.sim_threshold:
                    _, payload, _ = bucket[best_key]
                    bucket.move_to_end(best_key)
                    return copy.deepcopy(payload), round(best_sim, 4)
            return None, 0.0

    def put(self, tenant_id: str, norm_query: str, query_vec: np.ndarray, payload: dict[str, Any]) -> None:
        with self._lock:
            bucket = self._buckets.setdefault(tenant_id, OrderedDict())
            bucket[norm_query] = (query_vec.copy(), copy.deepcopy(payload), time.time())
            bucket.move_to_end(norm_query)
            while len(bucket) > self.max_size:
                bucket.popitem(last=False)

    def clear_tenant(self, tenant_id: str) -> None:
        with self._lock:
            self._buckets.pop(tenant_id, None)

    def clear_all(self) -> None:
        with self._lock:
            self._buckets.clear()

    def count(self, tenant_id: str) -> int:
        now = time.time()
        with self._lock:
            bucket = self._buckets.get(tenant_id)
            if not bucket:
                return 0
            return sum(1 for _, (_, _, ts) in bucket.items() if now - ts <= self.ttl_seconds)
