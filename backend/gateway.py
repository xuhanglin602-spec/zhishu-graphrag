"""API Gateway security (HS256 JWT + API Key), continuous Token Bucket rate limiter, and Prometheus metrics."""

from __future__ import annotations

import os
import threading
import time
from typing import Any

import jwt

JWT_SECRET = os.getenv("GRAPHRAG_JWT_SECRET", "zhishu-graphrag-demo-secret-key-2026-change-in-prod")
JWT_ALGORITHM = "HS256"


def issue_jwt_token(tenant_id: str, role: str, subject: str = "demo-user", ttl_seconds: int = 7200) -> dict[str, Any]:
    now = int(time.time())
    payload = {
        "sub": subject,
        "tenant_id": tenant_id,
        "role": role,
        "iat": now,
        "exp": now + ttl_seconds,
        "iss": "zhishu-graphrag-gateway",
    }
    token = jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)
    return {"access_token": token, "token_type": "bearer", "expires_in": ttl_seconds, "claims": payload}


def verify_jwt_token(token: str) -> dict[str, Any] | None:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError:
        return None


class TokenBucketRateLimiter:
    """Thread-safe continuous-refill token bucket limiter per tenant."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        # tenant_id -> (tokens, last_refill_ts)
        self._buckets: dict[str, tuple[float, float]] = {}

    def allow(self, tenant_id: str, rpm_limit: int, enforce: bool = True) -> tuple[bool, int, int, int]:
        """Return (allowed, remaining_tokens, limit, retry_after_seconds)."""
        now = time.time()
        capacity = max(1, int(rpm_limit))
        refill_per_sec = capacity / 60.0

        with self._lock:
            tokens, last_ts = self._buckets.get(tenant_id, (float(capacity), now))
            elapsed = max(0.0, now - last_ts)
            tokens = min(float(capacity), tokens + elapsed * refill_per_sec)

            if not enforce:
                tokens = max(0.0, tokens - 1.0)
                self._buckets[tenant_id] = (tokens, now)
                return True, int(tokens), capacity, 0

            if tokens >= 1.0:
                tokens -= 1.0
                self._buckets[tenant_id] = (tokens, now)
                return True, int(tokens), capacity, 0

            self._buckets[tenant_id] = (tokens, now)
            needed = 1.0 - tokens
            retry_after = max(1, int(needed / max(refill_per_sec, 1e-6)) + 1)
            return False, 0, capacity, retry_after

    def recent_consumed(self, tenant_id: str, rpm_limit: int) -> int:
        now = time.time()
        capacity = max(1, int(rpm_limit))
        refill_per_sec = capacity / 60.0
        with self._lock:
            tokens, last_ts = self._buckets.get(tenant_id, (float(capacity), now))
            tokens = min(float(capacity), tokens + max(0.0, now - last_ts) * refill_per_sec)
            return max(0, capacity - int(tokens))

    def reset_all(self) -> None:
        with self._lock:
            self._buckets.clear()


def format_prometheus_metrics(
    total_requests: int,
    rate_limit_blocks: int,
    cache_hits: int,
    traces: list[dict[str, Any]],
    tenants: dict[str, dict[str, Any]],
) -> str:
    """Export strictly grouped Prometheus exposition text format metrics."""
    lines: list[str] = [
        "# HELP graphrag_requests_total Total API requests handled by the GraphRAG gateway.",
        "# TYPE graphrag_requests_total counter",
        f"graphrag_requests_total {total_requests}",
        "# HELP graphrag_rate_limit_blocks_total Total requests rejected with HTTP 429 by token bucket.",
        "# TYPE graphrag_rate_limit_blocks_total counter",
        f"graphrag_rate_limit_blocks_total {rate_limit_blocks}",
        "# HELP graphrag_cache_hits_total Total tenant-isolated semantic cache hits.",
        "# TYPE graphrag_cache_hits_total counter",
        f"graphrag_cache_hits_total {cache_hits}",
        "# HELP graphrag_tenant_documents Number of persisted documents per tenant.",
        "# TYPE graphrag_tenant_documents gauge",
    ]
    for tid, t in tenants.items():
        lines.append(f'graphrag_tenant_documents{{tenant="{tid}"}} {len(t["documents"])}')

    lines.extend([
        "# HELP graphrag_tenant_graph_nodes Number of knowledge graph nodes per tenant.",
        "# TYPE graphrag_tenant_graph_nodes gauge",
    ])
    for tid, t in tenants.items():
        lines.append(f'graphrag_tenant_graph_nodes{{tenant="{tid}"}} {len(t["graph"]["nodes"])}')

    lines.extend([
        "# HELP graphrag_tenant_spent_cny Cumulative model spend in CNY per tenant.",
        "# TYPE graphrag_tenant_spent_cny gauge",
    ])
    for tid, t in tenants.items():
        lines.append(f'graphrag_tenant_spent_cny{{tenant="{tid}"}} {t["quota"]["spent_cny"]:.4f}')

    lines.extend([
        "# HELP graphrag_request_latency_ms_avg Average latency from recent trace window.",
        "# TYPE graphrag_request_latency_ms_avg gauge",
    ])
    if traces:
        avg_lat = sum(t["total_ms"] for t in traces) / len(traces)
        lines.append(f"graphrag_request_latency_ms_avg {avg_lat:.2f}")
        tok_by_model: dict[str, int] = {}
        for t in traces:
            m = t["model_used"].replace('"', "'")
            tok_by_model[m] = tok_by_model.get(m, 0) + t["prompt_tokens"] + t["completion_tokens"]
        lines.extend([
            "# HELP graphrag_tokens_total Total tokens recorded in recent trace window by model.",
            "# TYPE graphrag_tokens_total counter",
        ])
        for m, toks in tok_by_model.items():
            lines.append(f'graphrag_tokens_total{{model="{m}"}} {toks}')
    else:
        lines.append("graphrag_request_latency_ms_avg 0.00")

    return "\n".join(lines) + "\n"
