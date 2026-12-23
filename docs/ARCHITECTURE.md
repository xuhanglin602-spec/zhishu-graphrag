# Architecture & Engineering Design

This document describes the internal architecture, algorithms, storage schema, security model, and horizontal scaling path of **Zhishu GraphRAG**.

---

## 1. Layered Platform Architecture

```mermaid
flowchart TB
    subgraph S["1. Application Scenarios (User Portal)"]
        S1["Knowledge Q&A (SSE)"]
        S2["Multi-turn Chat"]
        S3["Document Search"]
        S4["Relation Query"]
        S5["Ops Assistant"]
    end

    subgraph I["2. Integration Platform"]
        I1["API Gateway\nJWT / API Key / Tenant Routing / Token Bucket"]
        I2["Admin & User Portals"]
        I3["OpenAI-Compatible /v1 & Webhooks"]
    end

    subgraph W["3. Operations Workbench"]
        W1["Hybrid Retrieval Engine\nLSA Vector + BM25 + PPR + RRF"]
        W2["Knowledge Graph Platform\nNER/RE + NetworkX + Louvain"]
        W3["Async Ingestion Pipeline\nParse -> Chunk -> Embed -> Build"]
        W4["4-Tier Evaluation Platform\nRecall / Ranking / Gen / System"]
    end

    subgraph G["4. Governance Platform"]
        G1["Multi-Tenant Isolation\nData / Index / Cache / Quota"]
        G2["3-Role RBAC Matrix"]
        G3["Trace Waterfall & Prometheus /metrics"]
        G4["Feature Flags & Cloud Modes"]
    end

    subgraph M["5. Model Platform"]
        M1["Tiered Chat LLM Router\nL1 / L2 / L3 / Private"]
        M2["Embedding Service\nTF-IDF + TruncatedSVD"]
        M3["Extraction Engine\njieba.posseg / External LLM"]
    end

    S --> I --> W --> G
    W -.-> M
    G -.-> M
```

---

## 2. Online Query Execution Flow

```mermaid
sequenceDiagram
    participant C as Client / Portal
    participant GW as API Gateway
    participant SC as Tenant Semantic Cache
    participant R as Hybrid Retrieval
    participant GE as NetworkX Graph Engine
    participant MR as Tiered LLM Router
    participant DB as SQLite WAL

    C->>GW: POST /api/app/qa/stream (JWT / API Key / Headers)
    GW->>GW: Verify Identity, RBAC Permission & Token Bucket
    GW->>SC: Lookup (exact or cosine >= 0.93 within tenant)
    alt Cache Hit
        SC-->>C: SSE meta + delta + done (0 tokens)
    else Cache Miss
        par Lexical & Dense Recall
            R->>R: jieba + Okapi BM25 + TF-IDF/SVD LSA
        and Graph Recall (if flag enabled)
            R->>GE: Entity Linking + Personalized PageRank
            GE-->>R: Subgraph + Louvain Communities + Chunk Scores
        end
        R->>R: Weighted RRF + Multi-Feature Cross-Rerank
        R->>MR: Route by complexity, sensitivity, cloud mode & flag
        MR-->>C: SSE meta -> incremental delta -> done
        GW->>DB: Persist Trace, Cost & Spend Counter
    end
```

---

## 3. Asynchronous Document Ingestion Pipeline

1. **Parse** (`backend/pipeline.py`): Extracts structured text from `.pdf` (`pypdfium2` with `pdfplumber` fallback), `.docx` (`python-docx` paragraphs + tables), and `.md`/`.txt`/`.csv`/`.json` (`utf-8`/`utf-8-sig`/`gb18030`).
2. **Chunk** (`semantic_chunk_text`): Splits by Markdown headings, blank lines, and sentence boundaries with sliding overlap (`max_chars=260`, `overlap=45`).
3. **Vectorize** (`backend/retrieval.py`): Extracts candidate entities, inserts document chunks into SQLite, and rebuilds the tenant-isolated `OkapiBM25` + `TfidfVectorizer` + `TruncatedSVD` index off the main event loop via `asyncio.to_thread`.
4. **Graph Build** (`backend/graph_engine.py`): Runs `jieba.posseg`, domain regex, and intra-sentence verb-anchored relation extraction; merges new nodes/edges into the tenant's `NetworkX` graph; executes **Louvain community detection** (`resolution=1.0`, `seed=42`); persists `graph_state`; and invalidates the tenant's semantic cache.

Document deletion (`DELETE /api/workbench/documents/{doc_id}`) performs the reverse cleanup: removes the document row, drops provenance references and orphaned nodes/edges, rebuilds BM25/LSA and Louvain communities, persists `graph_state`, and clears the tenant cache.

---

## 4. Algorithmic Formulation

### Okapi BM25
$$\text{IDF}(t) = \ln\left(\frac{N - n(t) + 0.5}{n(t) + 0.5} + 1\right), \qquad \text{score}(D, Q) = \sum_{t \in Q} \text{IDF}(t) \cdot \frac{f(t, D)(k_1 + 1)}{f(t, D) + k_1\left(1 - b + b \cdot \frac{|D|}{\text{avgdl}}\right)}$$
Defaults: $k_1 = 1.5, \; b = 0.75$.

### Dense Semantic Projection (Local Mode)
- `TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True)` over mixed Chinese-English `jieba.lcut_for_search` tokens preserving technical codes (e.g., `ERR-E402`, `SP-BRG-7014`).
- `TruncatedSVD(n_components=k, random_state=42)` where $k = \min(48, N_{\text{chunks}} - 1, N_{\text{features}} - 1)$, followed by L2 normalization.
- Vector recall blends $0.55 \cdot \cos_{\text{LSA}} + 0.45 \cdot \cos_{\text{TF-IDF}}$ to balance low-rank semantics and rare-term precision.

### Personalized PageRank Graph Recall
Given linked seed entity weights $p(v)$ normalized to $\sum p(v) = 1$, NetworkX runs Personalized PageRank ($\alpha = 0.82$) over the weighted undirected projection of the tenant graph. Entity PPR scores aggregate back to chunks via entity mention hits and document provenance links, and to Louvain communities by total PPR mass.

### Weighted RRF & Multi-Feature Cross-Reranker
$$\text{RRF}(d) = \frac{w_d}{k_0 + r_{\text{dense}}(d)} + \frac{w_b}{k_0 + r_{\text{bm25}}(d)} + \frac{w_g}{k_0 + r_{\text{graph}}(d)}, \qquad k_0 = 12$$
Final score (when `enable_rerank=true`):
$$S(d) = 0.34\,\widetilde{\text{RRF}} + 0.24\,s_{\text{vec}} + 0.16\,s_{\text{bm25}} + 0.16\,s_{\text{graph}} + 0.07\,\text{cov}_Q + 0.03\,\min(1, 8\,\text{PR}_{\text{ent}})$$

### 4-Tier Automated Evaluation
- **L1 Recall**: `Recall@5` (expected document in top 5) and `graph_hit_rate` (fraction of expected entities present in recalled subgraph).
- **L2 Ranking**: `MRR@5` and graded `NDCG@5` (`rel=2` for exact `expected_chunk`, `rel=1` for same `expected_doc`).
- **L3 Generation**: Clause-level token grounding (`Faithfulness`) against retrieved evidence, plus `Answer Relevance` ($0.6 \cdot \text{key\_fact\_coverage} + 0.4 \cdot \text{LSA\_cosine}$).
- **L4 System**: Measured retrieval latency plus routed model tier generation latency (`P95`) and token-based cost per 1K calls.

---

## 5. Security & Multi-Tenant Isolation

- **Identity precedence**: `Authorization: Bearer <token>` (verified HS256 JWT or active `sk-*` API key) always overrides client-supplied `X-Tenant-Id` and `X-Role` headers. Invalid or expired tokens return `HTTP 401`.
- **Privilege boundaries**: `super_admin` > `tenant_admin` > `member`. Non-`super_admin` callers receive `HTTP 403` when attempting to issue `super_admin` keys/JWTs, cross-tenant tokens, global feature flags, or cloud-mode changes.
- **Third-party API**: `POST /v1/chat/completions` strictly requires `Authorization: Bearer <API-Key | JWT>`.
- **External LLM SSRF guard**: `_call_external_llm` and `_stream_external_llm` only permit `http://` and `https://` base URLs with non-empty hostnames.
- **SPA path traversal guard**: `serve_spa` checks `candidate.is_relative_to(dist_root)`.

---

## 6. SQLite WAL Storage Schema

| Table | Primary Key | Key Indexes | Purpose |
| :--- | :--- | :--- | :--- |
| `tenants` | `id` | — | Tenant metadata, quotas, API keys, ops metrics, eval baseline |
| `documents` | `id` | `(tenant_id, created_at DESC)` | Persisted documents and chunk lists |
| `graph_state` | `tenant_id` | — | Graph nodes, edges, and Louvain communities |
| `traces` | `trace_id` | `(tenant_id, created_at DESC)` | Full request Span waterfalls, token counts, costs |
| `eval_runs` | `run_id` | `(tenant_id, created_at DESC)` | Historical 4-tier evaluation snapshots & deltas |
| `async_tasks` | `task_id` | `(tenant_id, created_at DESC)` | 4-stage ingestion job status & stage timings |
| `platform_config` | `key` | — | Feature flags, cloud mode, external LLM config, webhook logs, counters |

All SQLite connections use `contextlib.closing(...)` wrapped in `threading.RLock()` to prevent handle leaks under Windows and concurrent FastAPI threadpool access.

---

## 7. Production Scaling Path

The repository ships with zero-dependency local engines for reproducible self-hosted execution. To scale to multi-replica deployments and millions of chunks, swap the following adapters without altering upper-layer API contracts:

| Component | Current Self-Hosted Adapter | Horizontal Production Target |
| :--- | :--- | :--- |
| Document & Metadata Store | SQLite (WAL) | PostgreSQL |
| Vector & Lexical Index | In-memory BM25 + SVD LSA | Qdrant / Milvus / pgvector + OpenSearch |
| Graph Storage & Algorithms | NetworkX DiGraph | Neo4j / NebulaGraph |
| Semantic Cache & Rate Limiter | In-process LRU+TTL / Token Bucket | Redis Cluster (Lua atomic scripts) |
| Async Ingestion Queue | FastAPI `asyncio.create_task` + `to_thread` | Celery / Kafka / Redis Streams |
| Observability | Prometheus `/metrics` pull endpoint | OpenTelemetry Collector + Grafana / Tempo |
