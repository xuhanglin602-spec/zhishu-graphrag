"""Comprehensive automated test suite for the Enterprise Multi-Tenant GraphRAG Platform.

Each test runs against an isolated temporary SQLite WAL database (`tmp_path`)
so it never mutates or locks the live demo database.
"""

from __future__ import annotations

import io
import shutil
import sys
import time
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main as app_module  # noqa: E402
from engine import PlatformState  # noqa: E402


@pytest.fixture()
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    sandbox_dir = BACKEND_DIR / ".test_tmp" / uuid.uuid4().hex
    sandbox_dir.mkdir(parents=True, exist_ok=True)
    isolated_db = sandbox_dir / "test_graphrag.db"
    test_state = PlatformState(db_path=isolated_db)
    monkeypatch.setattr(app_module, "state", test_state)
    try:
        with TestClient(app_module.app) as c:
            yield c
    finally:
        shutil.rmtree(sandbox_dir, ignore_errors=True)


def test_multitenant_isolation_and_semantic_cache(client: TestClient) -> None:
    # Query Star tenant for AML rule (belongs only to Fin tenant)
    r_star = client.post(
        "/api/app/qa",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "member"},
        json={"query": "华鼎金融 AML 红色预警 24小时 STR 可疑交易报告"},
    )
    assert r_star.status_code == 200
    d_star = r_star.json()
    assert all(c["doc_id"].startswith("doc-star-") for c in d_star["citations"])

    # Query Fin tenant -> hits Fin docs & populates Fin semantic cache
    r_fin1 = client.post(
        "/api/app/qa",
        headers={"X-Tenant-Id": "tenant-fin", "X-Role": "member"},
        json={"query": "触发 AML 红色预警后需要在多久内提交 STR 报告？"},
    )
    assert r_fin1.status_code == 200
    assert r_fin1.json()["cache_hit"] is False
    assert any(c["doc_id"] == "doc-fin-1" for c in r_fin1.json()["citations"])

    # Repeat exact query on Fin tenant -> semantic cache HIT
    r_fin2 = client.post(
        "/api/app/qa",
        headers={"X-Tenant-Id": "tenant-fin", "X-Role": "member"},
        json={"query": "触发 AML 红色预警后需要在多久内提交 STR 报告？"},
    )
    assert r_fin2.status_code == 200
    assert r_fin2.json()["cache_hit"] is True
    assert r_fin2.json()["cost_cny"] == 0.0

    # Same query under Star tenant MUST NOT hit Fin cache
    r_star_same = client.post(
        "/api/app/qa",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "member"},
        json={"query": "触发 AML 红色预警后需要在多久内提交 STR 报告？"},
    )
    assert r_star_same.status_code == 200
    assert r_star_same.json()["cache_hit"] is False


def test_rbac_three_roles_and_jwt_auth(client: TestClient) -> None:
    # Member blocked from governance & workbench endpoints
    assert client.get("/api/governance/overview", headers={"X-Tenant-Id": "tenant-star", "X-Role": "member"}).status_code == 403
    assert client.post(
        "/api/governance/flags",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "member"},
        json={"key": "enable_graph_recall", "enabled": False},
    ).status_code == 403

    # Tenant admin can inspect own traces & own routing entry, but blocked from global flags / escalation
    gov_ta = client.get("/api/governance/overview", headers={"X-Tenant-Id": "tenant-fin", "X-Role": "tenant_admin"})
    assert gov_ta.status_code == 200
    assert len(gov_ta.json()["tenants"]) == 1
    assert gov_ta.json()["tenants"][0]["id"] == "tenant-fin"

    int_ta = client.get("/api/integration/overview", headers={"X-Tenant-Id": "tenant-fin", "X-Role": "tenant_admin"})
    assert int_ta.status_code == 200
    assert len(int_ta.json()["routing_table"]) == 1
    assert int_ta.json()["routing_table"][0]["tenant_id"] == "tenant-fin"

    assert client.post(
        "/api/governance/flags",
        headers={"X-Tenant-Id": "tenant-fin", "X-Role": "tenant_admin"},
        json={"key": "enable_graph_recall", "enabled": False},
    ).status_code == 403

    # Privilege escalation & cross-tenant JWT/API-Key minting MUST be blocked with 403
    assert client.post(
        "/api/integration/jwt-issue",
        headers={"X-Tenant-Id": "tenant-fin", "X-Role": "tenant_admin"},
        json={"tenant_id": "tenant-star", "role": "member"},
    ).status_code == 403
    assert client.post(
        "/api/integration/jwt-issue",
        headers={"X-Tenant-Id": "tenant-fin", "X-Role": "tenant_admin"},
        json={"tenant_id": "tenant-fin", "role": "super_admin"},
    ).status_code == 403
    assert client.post(
        "/api/integration/api-keys",
        headers={"X-Tenant-Id": "tenant-fin", "X-Role": "tenant_admin"},
        json={"name": "escalate", "role": "super_admin"},
    ).status_code == 403

    # Super admin issues real HS256 JWT for tenant-fin member
    tok_res = client.post(
        "/api/integration/jwt-issue",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"},
        json={"tenant_id": "tenant-fin", "role": "member", "subject": "pytest-user"},
    )
    assert tok_res.status_code == 200
    jwt_token = tok_res.json()["access_token"]

    # Calling with valid JWT overrides spoofed headers
    probe = client.get("/api/bootstrap", headers={"Authorization": f"Bearer {jwt_token}", "X-Tenant-Id": "tenant-star", "X-Role": "super_admin"})
    assert probe.status_code == 200
    assert probe.json()["auth_mode"] == "jwt"
    assert probe.json()["active_tenant"]["id"] == "tenant-fin"
    assert probe.json()["active_role"]["id"] == "member"

    # Invalid JWT returns 401
    bad = client.get("/api/bootstrap", headers={"Authorization": "Bearer invalid.jwt.token"})
    assert bad.status_code == 401


def test_token_bucket_rate_limiting(client: TestClient) -> None:
    r = client.post(
        "/api/integration/rate-limit",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"},
        json={"rate_limit_rpm": 2},
    )
    assert r.status_code == 200

    p1 = client.post("/api/integration/gateway-probe", headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"})
    p2 = client.post("/api/integration/gateway-probe", headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"})
    p3 = client.post("/api/integration/gateway-probe", headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"})
    assert p1.status_code == 200
    assert p2.status_code == 200
    assert p3.status_code == 429
    assert "Retry-After" in p3.headers
    assert p3.headers.get("X-RateLimit-Remaining") == "0"

    # Disable rate limiter feature flag -> request succeeds again
    client.post(
        "/api/governance/flags",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"},
        json={"key": "enable_rate_limit", "enabled": False},
    )
    p4 = client.post("/api/integration/gateway-probe", headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"})
    assert p4.status_code == 200


def test_hybrid_retrieval_bm25_svd_ppr_and_degradation(client: TestClient) -> None:
    # Full hybrid mode
    r_full = client.post(
        "/api/app/search",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"},
        json={"query": "检索引擎 向量召回 BM25 Personalized PageRank 融合精排", "top_k": 4},
    )
    assert r_full.status_code == 200
    d_full = r_full.json()
    assert d_full["flags_applied"]["graph_recall"] is True
    assert len(d_full["graph_results"]) > 0
    assert len(d_full["subgraph"]["nodes"]) > 0
    assert any(item["bm25_score"] > 0 for item in d_full["fused_results"])
    assert d_full["fused_results"][0]["doc_id"] == "doc-star-2"

    # Degraded pure vector/BM25 mode via override
    r_deg = client.post(
        "/api/app/search",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"},
        json={"query": "检索引擎 向量召回 BM25 融合精排", "override_graph": False, "override_rerank": False},
    )
    assert r_deg.status_code == 200
    d_deg = r_deg.json()
    assert d_deg["flags_applied"]["graph_recall"] is False
    assert d_deg["graph_results"] == []
    assert d_deg["subgraph"]["nodes"] == []

    # Real LSA embedding similarity distinguishes related vs unrelated texts
    sim_hi = client.post(
        "/api/model/embed-test",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"},
        json={"text_a": "API网关通过令牌桶实现限流保护", "text_b": "API网关限流与429令牌桶配额"},
    ).json()["similarity"]
    sim_lo = client.post(
        "/api/model/embed-test",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"},
        json={"text_a": "API网关通过令牌桶实现限流保护", "text_b": "五轴CNC主轴过热更换陶瓷轴承"},
    ).json()["similarity"]
    assert sim_hi > sim_lo


def test_real_file_upload_ingest_and_sqlite_persistence(client: TestClient) -> None:
    md_content = (
        "# 量子网关容灾方案\n\n"
        "当「量子网关」检测到主集群延迟过高时，自动触发「熔断切换器」将流量导向「星盾备用集群」。"
        "同时上报「可观测Trace」并由「管控平台」记录审计事件。"
    ).encode("utf-8")

    upload_res = client.post(
        "/api/workbench/tasks/upload",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "tenant_admin"},
        files={"file": ("quantum_gateway.md", io.BytesIO(md_content), "text/markdown")},
        data={"category": "灾备规范"},
    )
    assert upload_res.status_code == 200
    task_id = upload_res.json()["task_id"]

    # Wait briefly for async 4-stage pipeline to complete
    status = "queued"
    for _ in range(30):
        tasks = client.get("/api/workbench/tasks", headers={"X-Tenant-Id": "tenant-star", "X-Role": "tenant_admin"}).json()["tasks"]
        target = next((t for t in tasks if t["task_id"] == task_id), None)
        if target and target["status"] == "completed":
            status = "completed"
            break
        time.sleep(0.15)
    assert status == "completed"

    # Verify newly ingested entities are searchable and persisted in a fresh PlatformState reading the SAME SQLite file
    db_path = app_module.state.store.db_path
    reloaded = PlatformState(db_path=db_path)
    doc_titles = [d["title"] for d in reloaded.get_tenant("tenant-star")["documents"]]
    assert "quantum_gateway" in doc_titles
    node_ids = {n["id"] for n in reloaded.get_tenant("tenant-star")["graph"]["nodes"]}
    assert "量子网关" in node_ids or "熔断切换器" in node_ids

    qa = client.post(
        "/api/app/qa",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "member"},
        json={"query": "量子网关延迟过高时触发什么切换到星盾备用集群？"},
    )
    assert qa.status_code == 200
    assert "量子网关" in qa.json()["answer"] or "星盾备用集群" in qa.json()["answer"]


def test_real_eval_regression_detects_graph_degradation(client: TestClient) -> None:
    # Run baseline with all flags ON
    r_on = client.post("/api/workbench/eval/run", headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"})
    assert r_on.status_code == 200
    d_on = r_on.json()
    assert d_on["current"]["graph_hit_rate"] > 0.5
    assert d_on["current"]["recall_at_5"] >= 0.8

    # Promote current run as baseline
    prom = client.post(
        "/api/workbench/eval/promote",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"},
        json={"run_id": d_on["run_id"]},
    )
    assert prom.status_code == 200

    # Turn OFF graph recall -> regression gate MUST detect drop and fail!
    client.post(
        "/api/governance/flags",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"},
        json={"key": "enable_graph_recall", "enabled": False},
    )
    r_off = client.post("/api/workbench/eval/run", headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"})
    assert r_off.status_code == 200
    d_off = r_off.json()
    assert d_off["current"]["graph_hit_rate"] == 0.0
    assert d_off["gate_passed"] is False
    assert "REGRESSION ALERT" in d_off["verdict"]


def test_sse_stream_openai_compat_and_prometheus(client: TestClient) -> None:
    # SSE stream
    with client.stream(
        "POST",
        "/api/app/qa/stream",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "member"},
        json={"query": "API网关如何限流？"},
    ) as resp:
        assert resp.status_code == 200
        body = "".join(resp.iter_text())
        assert "event: meta" in body
        assert "event: delta" in body
        assert "event: done" in body

    # OpenAI compatible endpoint requires Bearer auth (401 without token)
    oai_unauth = client.post(
        "/v1/chat/completions",
        json={"model": "auto-tiered-router", "messages": [{"role": "user", "content": "test"}]},
    )
    assert oai_unauth.status_code == 401

    # OpenAI compatible endpoint using tenant API key
    oai = client.post(
        "/v1/chat/completions",
        headers={"Authorization": "Bearer sk-fin-prod-3c8e1a"},
        json={"model": "auto-tiered-router", "messages": [{"role": "user", "content": "反洗钱大额预警多少小时上报？"}]},
    )
    assert oai.status_code == 200
    oai_data = oai.json()
    assert oai_data["object"] == "chat.completion"
    assert oai_data["usage"]["total_tokens"] > 0

    # Prometheus metrics (verify strictly grouped # HELP / # TYPE headers)
    metrics = client.get("/metrics")
    assert metrics.status_code == 200
    assert "# TYPE graphrag_tenant_documents gauge" in metrics.text
    assert "# TYPE graphrag_tenant_graph_nodes gauge" in metrics.text
    assert "# TYPE graphrag_tenant_spent_cny gauge" in metrics.text
    assert "graphrag_requests_total" in metrics.text

    # Health endpoint
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["storage"] == "sqlite-wal"


def test_real_docx_file_upload_and_document_delete(client: TestClient) -> None:
    from docx import Document

    buf = io.BytesIO()
    doc = Document()
    doc.add_paragraph("「星盾灾备中心」负责核心集群双活容灾切换。")
    table = doc.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "组件"
    table.cell(0, 1).text = "RTO目标"
    table.cell(1, 0).text = "星盾切换网关"
    table.cell(1, 1).text = "30秒"
    doc.save(buf)
    buf.seek(0)

    up = client.post(
        "/api/workbench/tasks/upload",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "tenant_admin"},
        files={
            "file": (
                "starshield_dr.docx",
                buf,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
        data={"category": "灾备SOP"},
    )
    assert up.status_code == 200
    task_id = up.json()["task_id"]

    status = "queued"
    for _ in range(30):
        tasks = client.get(
            "/api/workbench/tasks",
            headers={"X-Tenant-Id": "tenant-star", "X-Role": "tenant_admin"},
        ).json()["tasks"]
        target = next((t for t in tasks if t["task_id"] == task_id), None)
        if target and target["status"] == "completed":
            status = "completed"
            break
        time.sleep(0.15)
    assert status == "completed"

    graph_before = client.get(
        "/api/workbench/graph",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "tenant_admin"},
    ).json()
    uploaded = next((d for d in graph_before["documents"] if d["title"] == "starshield_dr"), None)
    assert uploaded is not None

    # Verify table cell content was parsed and is searchable
    search_res = client.post(
        "/api/app/search",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "member"},
        json={"query": "星盾切换网关 RTO目标 30秒"},
    ).json()
    assert any(r["doc_id"] == uploaded["id"] for r in search_res["fused_results"])

    # Delete the uploaded document and confirm orphan cleanup & 404 on repeat delete
    del_res = client.delete(
        f"/api/workbench/documents/{uploaded['id']}",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "tenant_admin"},
    )
    assert del_res.status_code == 200
    assert del_res.json()["deleted_doc_id"] == uploaded["id"]

    del_again = client.delete(
        f"/api/workbench/documents/{uploaded['id']}",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "tenant_admin"},
    )
    assert del_again.status_code == 404

    graph_after = client.get(
        "/api/workbench/graph",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "tenant_admin"},
    ).json()
    assert all(d["id"] != uploaded["id"] for d in graph_after["documents"])


def test_distinct_data_driven_ops_reports(client: TestClient) -> None:
    presets = ["综合运营周报", "知识盲区补全清单", "成本优化诊断报告"]
    bodies: list[str] = []
    for focus in presets:
        res = client.post(
            "/api/app/ops-assist",
            headers={"X-Tenant-Id": "tenant-star", "X-Role": "member"},
            json={"focus": focus},
        )
        assert res.status_code == 200
        data = res.json()
        assert "live_stats" in data
        bodies.append(data["report_markdown"])
    assert len(set(bodies)) == 3
    assert "低连接度图谱实体" in bodies[1]
    assert "按模型档位成本拆解" in bodies[2]


def test_cloud_mode_private_routing_enforcement(client: TestClient) -> None:
    # Member blocked from model router test endpoint
    assert client.post(
        "/api/model/route-test",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "member"},
        json={"query": "请分析多跳根因和策略对比"},
    ).status_code == 403

    # Switch to private cloud mode
    sw = client.post(
        "/api/governance/cloud-mode",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "super_admin"},
        json={"mode": "private"},
    )
    assert sw.status_code == 200

    # Complex query on standard tenant must be routed strictly to private model
    rt = client.post(
        "/api/model/route-test",
        headers={"X-Tenant-Id": "tenant-star", "X-Role": "tenant_admin"},
        json={"query": "请分析12月14日检索延迟毛刺的根因，并对比纯向量和图谱召回的策略利弊"},
    )
    assert rt.status_code == 200
    assert rt.json()["private_enforced"] is True
    assert rt.json()["model"]["scope"] == "private"


def test_health_head_and_db_path_env_override(client: TestClient) -> None:
    import os
    from storage import SQLiteStore

    get_health = client.get("/health")
    assert get_health.status_code == 200
    assert get_health.json()["status"] == "ok"

    head_health = client.head("/health")
    assert head_health.status_code == 200

    tmp_dir = Path(__file__).resolve().parents[1] / ".test_tmp" / uuid.uuid4().hex
    tmp_db = tmp_dir / "env_override.db"
    prev_env = os.environ.get("GRAPHRAG_DB_PATH")
    os.environ["GRAPHRAG_DB_PATH"] = str(tmp_db)
    try:
        store = SQLiteStore()
        assert store.db_path == tmp_db
        assert tmp_db.exists()
    finally:
        if prev_env is None:
            os.environ.pop("GRAPHRAG_DB_PATH", None)
        else:
            os.environ["GRAPHRAG_DB_PATH"] = prev_env
        shutil.rmtree(tmp_dir, ignore_errors=True)

