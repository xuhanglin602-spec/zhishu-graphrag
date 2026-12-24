"""FastAPI entry point implementing the 5-platform Enterprise GraphRAG AI Architecture."""

from __future__ import annotations

import asyncio
import os
import time
import uuid
from typing import Any

from fastapi import FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from engine import PlatformState
from gateway import issue_jwt_token, verify_jwt_token
from seed_data import CLOUD_MODES, MODEL_CATALOG, ROLES_MATRIX

app = FastAPI(title="智枢 GraphRAG · 企业级多租户 AI 平台", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

state = PlatformState()


# ---------- Request Models ----------
class QARequest(BaseModel):
    query: str = Field(..., min_length=1)
    history: list[dict[str, str]] = Field(default_factory=list)
    scenario: str = "知识问答"


class SearchRequest(BaseModel):
    query: str = Field(..., min_length=1)
    top_k: int = 4
    vector_weight: float = 0.55
    graph_weight: float = 0.45
    override_graph: bool | None = None
    override_rerank: bool | None = None


class GraphQueryRequest(BaseModel):
    source: str
    target: str = ""


class OpsReportRequest(BaseModel):
    focus: str = "综合运营周报"


class IngestTaskRequest(BaseModel):
    title: str = Field(..., min_length=2)
    category: str = "业务文档"
    content: str = Field(..., min_length=12)


class FlagToggleRequest(BaseModel):
    key: str
    enabled: bool


class CloudModeRequest(BaseModel):
    mode: str


class RateLimitConfigRequest(BaseModel):
    rate_limit_rpm: int = Field(..., ge=1, le=500)


class ApiKeyCreateRequest(BaseModel):
    name: str = Field(..., min_length=2)
    role: str = "member"


class JWTIssueRequest(BaseModel):
    tenant_id: str | None = None
    role: str = "member"
    subject: str = "demo-client"


class WebhookTestRequest(BaseModel):
    channel: str
    endpoint: str
    message: str


class EmbedTestRequest(BaseModel):
    text_a: str
    text_b: str


class ExtractTestRequest(BaseModel):
    title: str = "自定义文本抽取"
    text: str = Field(..., min_length=10)
    commit_to_graph: bool = False


class ExternalLLMConfigRequest(BaseModel):
    enabled: bool
    base_url: str = "https://api.openai.com/v1"
    api_key: str = ""
    model_name: str = "gpt-4o-mini"


class PromoteBaselineRequest(BaseModel):
    run_id: str


class OpenAICompatRequest(BaseModel):
    model: str = "auto-tiered-router"
    messages: list[dict[str, str]]


# ---------- Unified Gateway Identity & Rate-Limit Enforcement ----------
def resolve_identity(authorization: str, x_tenant_id: str, x_role: str) -> tuple[str, str, str]:
    """Authenticate via Bearer JWT, sk-* API key, or console demo headers."""
    auth = authorization.strip()
    if auth.lower().startswith("bearer "):
        token = auth[7:].strip()
        if token.startswith("sk-"):
            resolved = state.resolve_api_key(token)
            if not resolved:
                raise HTTPException(status_code=401, detail="无效或已吊销的 API Key")
            return resolved[0], resolved[1], "api_key"
        claims = verify_jwt_token(token)
        if not claims:
            raise HTTPException(status_code=401, detail="无效或已过期的 JWT Bearer 令牌")
        return str(claims.get("tenant_id", x_tenant_id)), str(claims.get("role", "member")), "jwt"
    return x_tenant_id, x_role, "header"


def enforce_gateway(
    tenant_id: str,
    role: str,
    permission: str,
    check_limit: bool = True,
) -> dict[str, Any]:
    if not state.check_permission(role, permission):
        raise HTTPException(
            status_code=403,
            detail=f"RBAC 权限拦截：当前角色「{ROLES_MATRIX.get(role, {}).get('name', role)}」无权限执行 {permission}",
        )
    if check_limit:
        allowed, remaining, limit, retry_after = state.check_rate_limit(tenant_id)
        if not allowed:
            raise HTTPException(
                status_code=429,
                detail=f"API网关令牌桶限流触发：租户 {tenant_id} 已达 {limit} RPM 上限，请在 {retry_after}s 后重试 (HTTP 429)",
                headers={
                    "X-RateLimit-Limit": str(limit),
                    "X-RateLimit-Remaining": "0",
                    "Retry-After": str(retry_after),
                },
            )
        return {"remaining": remaining, "limit": limit, "retry_after": 0}
    return {"remaining": -1, "limit": -1, "retry_after": 0}


# ---------- 0. Health, Prometheus Metrics & Bootstrap ----------
@app.api_route("/health", methods=["GET", "HEAD"])
def health_check() -> dict[str, Any]:
    return {"status": "ok", "version": "2.0.0", "storage": "sqlite-wal", "tenants": len(state.tenants)}


@app.get("/metrics", response_class=PlainTextResponse)
def prometheus_metrics() -> str:
    return state.get_prometheus_metrics()


@app.get("/api/bootstrap")
def get_bootstrap(
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, auth_mode = resolve_identity(authorization, x_tenant_id, x_role)
    tenant = state.get_tenant(tid)
    tenants_summary = [
        {
            "id": t["id"],
            "name": t["name"],
            "industry": t["industry"],
            "tier": t["tier"],
            "cloud_sensitivity": t["cloud_sensitivity"],
            "doc_count": len(t["documents"]),
            "node_count": len(t["graph"]["nodes"]),
            "edge_count": len(t["graph"]["edges"]),
            "quota": t["quota"],
        }
        for t in state.tenants.values()
    ]
    vec_idx = state.vector_indexes[tenant["id"]]
    return {
        "auth_mode": auth_mode,
        "active_tenant": {
            "id": tenant["id"],
            "name": tenant["name"],
            "industry": tenant["industry"],
            "tier": tenant["tier"],
            "cloud_sensitivity": tenant["cloud_sensitivity"],
            "quota": tenant["quota"],
            "doc_count": len(tenant["documents"]),
            "node_count": len(tenant["graph"]["nodes"]),
            "edge_count": len(tenant["graph"]["edges"]),
            "community_count": len(tenant["graph"]["communities"]),
        },
        "tenants": tenants_summary,
        "roles": ROLES_MATRIX,
        "active_role": ROLES_MATRIX.get(role, ROLES_MATRIX["super_admin"]),
        "feature_flags": state.feature_flags,
        "cloud_mode": state.cloud_mode,
        "cloud_modes": CLOUD_MODES,
        "model_catalog": {
            **MODEL_CATALOG,
            "embedding_model": {**MODEL_CATALOG["embedding_model"], "dimension": vec_idx.dimension},
        },
        "external_llm_config": {
            "enabled": state.external_llm_config["enabled"],
            "base_url": state.external_llm_config["base_url"],
            "model_name": state.external_llm_config["model_name"],
            "has_key": bool(state.external_llm_config["api_key"]),
        },
        "live_stats": {
            "total_requests": state.total_requests,
            "rate_limit_blocks": state.rate_limit_blocks,
            "cache_hits": state.cache_hits,
            "cache_entries": state.semantic_cache.count(tenant["id"]),
            "active_tasks": sum(1 for t in state.async_tasks if t["status"] == "running"),
            "trace_count": len(state.traces),
        },
    }


# ---------- 1. 应用场景 (Application Scenarios) ----------
@app.post("/api/app/qa")
def app_qa(
    req: QARequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    required_perm = "app:chat" if req.scenario == "多轮对话" else "app:qa"
    gw = enforce_gateway(tid, role, required_perm, check_limit=True)
    res = state.answer_query(tid, role, req.query, req.history, req.scenario)
    res["gateway"] = gw
    return res


@app.post("/api/app/qa/stream")
def app_qa_stream(
    req: QARequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> StreamingResponse:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    required_perm = "app:chat" if req.scenario == "多轮对话" else "app:qa"
    enforce_gateway(tid, role, required_perm, check_limit=True)
    return StreamingResponse(
        state.stream_answer_events(tid, role, req.query, req.history, req.scenario),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


@app.post("/api/app/search")
def app_search(
    req: SearchRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    gw = enforce_gateway(tid, role, "app:search", check_limit=True)
    res = state.retrieve(
        tid,
        req.query,
        top_k=req.top_k,
        vector_weight=req.vector_weight,
        graph_weight=req.graph_weight,
        override_graph=req.override_graph,
        override_rerank=req.override_rerank,
    )
    res["gateway"] = gw
    return res


@app.post("/api/app/graph-query")
def app_graph_query(
    req: GraphQueryRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "app:graph_query", check_limit=True)
    return state.query_graph_relation(tid, req.source, req.target)


@app.post("/api/app/ops-assist")
def app_ops_assist(
    req: OpsReportRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "app:ops_assist", check_limit=True)
    return state.generate_ops_report(tid, req.focus)


# ---------- 2. 集成平台 (Integration Platform) ----------
@app.get("/api/integration/overview")
def integration_overview(
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "integration:gateway", check_limit=False)
    tenant = state.get_tenant(tid)
    rpm = int(tenant["quota"]["rate_limit_rpm"])
    # Super admin can inspect all tenants; tenant_admin sees only their own routing entry
    visible_tenants = list(state.tenants.values()) if role == "super_admin" else [tenant]
    return {
        "tenant_id": tenant["id"],
        "tenant_name": tenant["name"],
        "rate_limit_rpm": rpm,
        "recent_1m_requests": state.rate_limiter.recent_consumed(tenant["id"], rpm),
        "rate_limit_enabled": state.feature_flags["enable_rate_limit"]["enabled"],
        "rate_limit_blocks": state.rate_limit_blocks,
        "api_keys": tenant["api_keys"],
        "webhooks": state.webhook_logs,
        "routing_table": [
            {
                "tenant_id": t["id"],
                "tenant_name": t["name"],
                "index_namespace": t["quota"]["index_namespace"],
                "graph_namespace": t["quota"]["graph_namespace"],
                "cache_namespace": t["quota"]["cache_namespace"],
                "rpm_limit": t["quota"]["rate_limit_rpm"],
            }
            for t in visible_tenants
        ],
    }


@app.post("/api/integration/rate-limit")
def update_rate_limit(
    req: RateLimitConfigRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "integration:gateway", check_limit=False)
    tenant = state.get_tenant(tid)
    tenant["quota"]["rate_limit_rpm"] = req.rate_limit_rpm
    state.store.save_tenant_meta(tenant)
    state.rate_limiter.reset_all()
    return {"ok": True, "rate_limit_rpm": req.rate_limit_rpm}


@app.post("/api/integration/gateway-probe")
def gateway_probe(
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, auth_mode = resolve_identity(authorization, x_tenant_id, x_role)
    gw = enforce_gateway(tid, role, "integration:gateway", check_limit=True)
    tenant = state.get_tenant(tid)
    return {
        "status": "200 OK",
        "auth_mode": auth_mode,
        "tenant_id": tenant["id"],
        "routed_index": tenant["quota"]["index_namespace"],
        "routed_graph": tenant["quota"]["graph_namespace"],
        "remaining_rpm": gw["remaining"],
        "limit_rpm": gw["limit"],
        "timestamp": time.strftime("%H:%M:%S"),
    }


@app.post("/api/integration/api-keys")
def create_api_key(
    req: ApiKeyCreateRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "integration:apikey", check_limit=False)
    if req.role not in ROLES_MATRIX:
        raise HTTPException(status_code=400, detail="未知角色类型")
    if role != "super_admin" and req.role == "super_admin":
        raise HTTPException(status_code=403, detail="权限不足：仅平台超管可创建 super_admin 级别密钥")
    tenant = state.get_tenant(tid)
    prefix = tenant["id"].replace("tenant-", "")
    new_key = {
        "key": f"sk-{prefix}-{uuid.uuid4().hex[:8]}",
        "name": req.name,
        "role": req.role,
        "status": "active",
        "created_at": time.strftime("%Y-%m-%d"),
    }
    tenant["api_keys"].insert(0, new_key)
    state.store.save_tenant_meta(tenant)
    return new_key


@app.post("/api/integration/jwt-issue")
def issue_jwt(
    req: JWTIssueRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "integration:apikey", check_limit=False)
    if req.role not in ROLES_MATRIX:
        raise HTTPException(status_code=400, detail="未知角色")
    target_tid = req.tenant_id or tid
    if role != "super_admin":
        if target_tid != tid:
            raise HTTPException(status_code=403, detail="越权拦截：非平台超管不能为其他租户签发 JWT")
        if req.role == "super_admin":
            raise HTTPException(status_code=403, detail="越权拦截：非平台超管不能签发 super_admin JWT")
    return issue_jwt_token(tenant_id=target_tid, role=req.role, subject=req.subject)


@app.post("/api/integration/webhook-test")
def test_webhook(
    req: WebhookTestRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "integration:third_party", check_limit=False)
    entry = {
        "id": f"wh-{uuid.uuid4().hex[:5]}",
        "channel": req.channel,
        "endpoint": req.endpoint,
        "status": "200 OK (Simulated)",
        "latency_ms": 62,
        "timestamp": time.strftime("%H:%M:%S"),
        "payload_preview": req.message,
    }
    state.append_webhook_log(entry)
    return entry


@app.post("/v1/chat/completions")
def openai_compatible_endpoint(
    req: OpenAICompatRequest,
    x_tenant_id: str = Header(default="tenant-star"),
    authorization: str = Header(default=""),
) -> dict[str, Any]:
    if not authorization.strip().lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="第三方接口要求提供 Authorization: Bearer <API-Key 或 JWT>")
    tid, role, _ = resolve_identity(authorization, x_tenant_id, "member")
    allowed, _, limit, retry_after = state.check_rate_limit(tid)
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail=f"Rate limit exceeded ({limit} RPM)",
            headers={"Retry-After": str(retry_after), "X-RateLimit-Limit": str(limit), "X-RateLimit-Remaining": "0"},
        )
    last_user = next((m["content"] for m in reversed(req.messages) if m.get("role") == "user"), "")
    res = state.answer_query(tid, role, last_user, req.messages[:-1], "第三方API对接")
    return {
        "id": f"chatcmpl-{res['trace_id']}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": res["routing"]["model"]["id"],
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": res["answer"]},
                "finish_reason": "stop",
            }
        ],
        "usage": {
            "prompt_tokens": res["tokens"]["prompt"],
            "completion_tokens": res["tokens"]["completion"],
            "total_tokens": res["tokens"]["total"],
        },
    }


# ---------- 3. 作业平台 (Workbench Platform) ----------
@app.get("/api/workbench/graph")
def get_tenant_graph(
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "app:graph_query", check_limit=False)
    tenant = state.get_tenant(tid)
    return {
        "tenant_id": tenant["id"],
        "tenant_name": tenant["name"],
        "graph_namespace": tenant["quota"]["graph_namespace"],
        "documents": [
            {"id": d["id"], "title": d["title"], "category": d["category"], "updated_at": d["updated_at"], "chunk_count": len(d["chunks"])}
            for d in tenant["documents"]
        ],
        "nodes": tenant["graph"]["nodes"],
        "edges": tenant["graph"]["edges"],
        "communities": tenant["graph"]["communities"],
    }


@app.get("/api/workbench/tasks")
def list_async_tasks(
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "workbench:tasks", check_limit=False)
    tasks = [t for t in state.async_tasks if t["tenant_id"] == tid]
    return {"tasks": tasks}


@app.post("/api/workbench/tasks/ingest")
async def create_ingest_task(
    req: IngestTaskRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "workbench:tasks", check_limit=False)
    task = state.create_ingest_task_record(tid, req.title, req.category)
    asyncio.create_task(state.run_ingest_task(task["task_id"], tid, req.title, req.category, content=req.content))
    return task


@app.post("/api/workbench/tasks/upload")
async def upload_ingest_file(
    file: UploadFile = File(...),
    category: str = Form(default="上传文档"),
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "workbench:tasks", check_limit=False)
    raw = await file.read()
    if len(raw) == 0:
        raise HTTPException(status_code=400, detail="上传文件为空")
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="文件超过 10MB 限制")
    filename = file.filename or "document.txt"
    title = filename.rsplit(".", 1)[0]
    task = state.create_ingest_task_record(tid, title, category)
    asyncio.create_task(
        state.run_ingest_task(task["task_id"], tid, title, category, filename=filename, raw_bytes=raw)
    )
    return task


@app.delete("/api/workbench/documents/{doc_id}")
def delete_workbench_document(
    doc_id: str,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "workbench:tasks", check_limit=False)
    try:
        return state.delete_document(tid, doc_id)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"租户 {tid} 中未找到文档 {doc_id}")


@app.get("/api/workbench/eval")
def get_eval_overview(
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "workbench:eval", check_limit=False)
    tenant = state.get_tenant(tid)
    history = [h for h in state.eval_history if h["tenant_id"] == tid]
    return {
        "tenant_id": tenant["id"],
        "baseline": tenant["eval_baseline"],
        "cases": tenant["eval_cases"],
        "history": history[:10],
    }


@app.post("/api/workbench/eval/run")
def run_eval_regression(
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "workbench:eval", check_limit=False)
    return state.run_evaluation(tid)


@app.post("/api/workbench/eval/promote")
def promote_baseline(
    req: PromoteBaselineRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "workbench:eval", check_limit=False)
    try:
        new_b = state.promote_eval_baseline(tid, req.run_id)
        return {"ok": True, "baseline": new_b}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


# ---------- 4. 管控平台 (Governance Platform) ----------
@app.get("/api/governance/overview")
def governance_overview(
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "governance:trace", check_limit=False)
    is_super = role == "super_admin"
    visible_traces = state.traces if is_super else [t for t in state.traces if t["tenant_id"] == tid]
    visible_tenants = list(state.tenants.values()) if is_super else [state.get_tenant(tid)]

    cost_by_model: dict[str, dict[str, Any]] = {}
    for tr in visible_traces:
        m = tr["model_used"]
        item = cost_by_model.setdefault(m, {"model": m, "tier": tr["model_tier"], "calls": 0, "tokens": 0, "cost_cny": 0.0})
        item["calls"] += 1
        item["tokens"] += tr["prompt_tokens"] + tr["completion_tokens"]
        item["cost_cny"] = round(item["cost_cny"] + tr["cost_cny"], 5)

    return {
        "is_super_admin": is_super,
        "tenants": [
            {
                "id": t["id"],
                "name": t["name"],
                "industry": t["industry"],
                "tier": t["tier"],
                "cloud_sensitivity": t["cloud_sensitivity"],
                "doc_count": len(t["documents"]),
                "node_count": len(t["graph"]["nodes"]),
                "cache_entries": state.semantic_cache.count(t["id"]),
                "quota": t["quota"],
            }
            for t in visible_tenants
        ],
        "roles_matrix": ROLES_MATRIX,
        "feature_flags": state.feature_flags,
        "cloud_mode": state.cloud_mode,
        "cloud_modes": CLOUD_MODES,
        "traces": visible_traces[:30],
        "cost_by_model": list(cost_by_model.values()),
    }


@app.post("/api/governance/flags")
def toggle_feature_flag(
    req: FlagToggleRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "governance:flags", check_limit=False)
    try:
        flag = state.set_feature_flag(req.key, req.enabled)
        return {"ok": True, "flag": flag}
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown feature flag")


@app.post("/api/governance/cloud-mode")
def set_cloud_mode(
    req: CloudModeRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "governance:cloud", check_limit=False)
    try:
        detail = state.set_cloud_mode(req.mode)
        return {"ok": True, "cloud_mode": state.cloud_mode, "detail": detail}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/governance/cache/clear")
def clear_tenant_cache(
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "governance:trace", check_limit=False)
    state.semantic_cache.clear_tenant(tid)
    return {"ok": True, "tenant_id": tid}


@app.post("/api/governance/reset")
def reset_platform_db(
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "governance:tenants", check_limit=False)
    state.reset_database()
    return {"ok": True, "message": "SQLite 演示数据库已重置为初始种子状态"}


# ---------- 5. 模型平台 (Model Platform) ----------
@app.post("/api/model/route-test")
def test_model_router(
    req: QARequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "model:router", check_limit=False)
    return state.route_chat_model(tid, req.query, len(req.history), req.scenario)


@app.post("/api/model/embed-test")
def test_embedding(
    req: EmbedTestRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "model:embedding", check_limit=False)
    return state.compute_embedding_pair(tid, req.text_a, req.text_b)


@app.post("/api/model/extract-test")
def test_extraction(
    req: ExtractTestRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "model:extract", check_limit=False)
    res = state.extract_entities_and_relations(tid, req.text, req.title)
    if req.commit_to_graph:
        added_n, added_e = state.commit_extracted_graph(tid, req.title, res)
        res["committed"] = True
        res["added_nodes"] = added_n
        res["added_edges"] = added_e
    else:
        res["committed"] = False
    return res


@app.post("/api/model/external-config")
def configure_external_llm(
    req: ExternalLLMConfigRequest,
    authorization: str = Header(default=""),
    x_tenant_id: str = Header(default="tenant-star"),
    x_role: str = Header(default="super_admin"),
) -> dict[str, Any]:
    tid, role, _ = resolve_identity(authorization, x_tenant_id, x_role)
    enforce_gateway(tid, role, "model:provider_config", check_limit=False)
    cfg = state.save_external_llm_config(req.enabled, req.base_url, req.model_name, req.api_key)
    return {
        "ok": True,
        "enabled": cfg["enabled"],
        "base_url": cfg["base_url"],
        "model_name": cfg["model_name"],
        "has_key": bool(cfg["api_key"]),
    }


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail}, headers=exc.headers)


# Optional single-container SPA serving when frontend/dist exists (e.g. Docker image)
_FRONTEND_DIST = __import__("pathlib").Path(__file__).resolve().parents[1] / "frontend" / "dist"
if _FRONTEND_DIST.is_dir():
    _assets_dir = _FRONTEND_DIST / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="assets")

    @app.api_route("/{full_path:path}", methods=["GET", "HEAD"])
    def serve_spa(full_path: str):
        dist_root = _FRONTEND_DIST.resolve()
        candidate = (dist_root / full_path).resolve()
        if full_path and candidate.is_file() and candidate.is_relative_to(dist_root):
            return FileResponse(str(candidate))
        return FileResponse(str(dist_root / "index.html"))


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=int(os.getenv("PORT", "8000")), reload=False)
