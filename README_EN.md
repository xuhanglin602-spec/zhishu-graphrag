<div align="center">

# Zhishu GraphRAG

**Enterprise Multi-Tenant Knowledge Base & GraphRAG Application Platform**

[![CI](https://github.com/xuhanglin602-spec/zhishu-graphrag/actions/workflows/ci.yml/badge.svg)](https://github.com/xuhanglin602-spec/zhishu-graphrag/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=0F172A)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](./Dockerfile)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[简体中文](./README.md) · [English](./README_EN.md) · [Architecture Docs](./docs/ARCHITECTURE.md)

</div>

<details open>
<summary><b>Table of Contents</b></summary>

- [Overview](#-overview)
- [Key Features](#-key-features)
- [System Architecture](#-system-architecture)
- [Quick Start](#-quick-start)
- [OpenAI-Compatible API](#-openai-compatible-api)
- [Configuration](#-configuration)
- [Development & Testing](#-development--testing)
- [Roadmap](#-roadmap)
- [Contributing](#-contributing)
- [License](#-license)

</details>

---

## 💡 Overview

**Zhishu GraphRAG** is a self-hosted, multi-tenant enterprise AI knowledge platform that unifies **document ingestion, hybrid vector + knowledge graph retrieval, tiered LLM routing, API gateway governance, observability, and 4-tier evaluation regression gating**.

It ships with zero-external-dependency local engines (`jieba` + Okapi BM25 + `TF-IDF/TruncatedSVD` LSA vectors + `NetworkX` Personalized PageRank / Louvain communities + weighted RRF cross-reranking) so the entire stack runs reproducibly without GPUs or cloud keys. It also exposes an **OpenAI-compatible `/v1/chat/completions` endpoint** and supports **upstream SSE token streaming** with any OpenAI-compatible LLM provider.

---

## ✨ Key Features

- **Hybrid GraphRAG Retrieval**: Parallel dense LSA vectors, Okapi BM25 lexical matching, and NetworkX Personalized PageRank subgraph recall, fused via weighted **RRF + multi-feature cross-reranking** with transparent 4-way score inspection.
- **Async Ingestion & Auto-Graph Construction**: Parses `.pdf` (`pypdfium2`), `.docx` (`python-docx`, including tables), `.md`, `.txt`, `.csv`, and `.json` with overlap-aware chunking, entity/relation extraction, **Louvain community detection**, SQLite WAL persistence, and clean document deletion with orphan-node pruning.
- **Multi-Tenant Security & API Gateway**: Tenant-isolated storage, indexes, **LRU + TTL semantic cache** (cosine ≥ 0.93), HS256 **JWT Bearer** & `sk-*` API Key authentication (verified tokens override request headers), 3-role RBAC (`super_admin`, `tenant_admin`, `member`), and a thread-safe **continuous-refill token bucket limiter** (`HTTP 429`, `X-RateLimit-*`, `Retry-After`).
- **Tiered LLM Routing & Cloud Modes**: Dynamic routing across L1 Fast / L2 Balanced / L3 Reasoning / Private Flagship tiers governed by query complexity, tenant sensitivity, **Public / Private / Hybrid Cloud** policy, and the `force_fast_llm` circuit-breaker flag.
- **Observability, Feature Flags & 4-Tier Evaluation**: Request Span waterfalls, per-model token/cost aggregation, compliant **Prometheus `/metrics`** exposition, 5 live feature flags, and automated evaluation (`Recall@5`, graph hit rate, `MRR@5`, graded `NDCG@5`, grounding `Faithfulness`, `Answer Relevance`, `P95` latency & cost) with baseline promotion and regression alerts.
- **Interactive Management Console**: 6 views covering Architecture Blueprint, Application Scenarios (with Markdown + citation chips + copy), Integration, Workbench (with graph community filtering & doc deletion), Governance, and Model Platform (including live session JWT mounting).

---

## 🔎 System Architecture

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the complete Mermaid architecture diagram, online query sequence diagram, mathematical formulas, SQLite WAL schema, security boundaries, and horizontal production scaling path.

---

## 🚀 Quick Start

### Docker Compose (Recommended)

```bash
git clone https://github.com/xuhanglin602-spec/zhishu-graphrag.git
cd zhishu-graphrag
cp .env.example .env
docker compose up --build -d
```

Open:
- Console UI: `http://127.0.0.1:8000`
- Swagger API Docs: `http://127.0.0.1:8000/docs`
- Health / Metrics: `http://127.0.0.1:8000/health` · `http://127.0.0.1:8000/metrics`

### Local Development

```bash
# Backend (http://127.0.0.1:8000)
cd backend
pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload

# Frontend (http://127.0.0.1:5173)
cd frontend
npm install
npm run dev
```

Windows users can also run `.\start.ps1` from the repository root.

### One-Click Cloud Deployment (Free Demo)

The multi-stage single-container image runs the full 3-tenant console with zero external API keys required:

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/xuhanglin602-spec/zhishu-graphrag)

- **Hugging Face Spaces (Docker · Free 2 vCPU / 16 GB)**: Pre-configured via [`deploy/huggingface/README.md`](./deploy/huggingface/README.md) and manual sync workflow [`.github/workflows/sync-hf-space.yml`](./.github/workflows/sync-hf-space.yml).
- **Render Blueprint (Managed HTTPS)**: Click the button above to deploy from [`render.yaml`](./render.yaml).
- Full step-by-step instructions are available in [docs/DEPLOY.md](./docs/DEPLOY.md).

---

## 🔌 OpenAI-Compatible API

`POST /v1/chat/completions` requires `Authorization: Bearer <API-Key or JWT>`.

```python
from openai import OpenAI

client = OpenAI(
    base_url="http://127.0.0.1:8000/v1",
    api_key="sk-star-prod-9a7f2c",
)

resp = client.chat.completions.create(
    model="auto-tiered-router",
    messages=[{"role": "user", "content": "How does the API gateway enforce tenant isolation and rate limiting?"}],
)
print(resp.choices[0].message.content)
```

---

## ⚙️ Configuration

Copy `.env.example` to `.env` (automatically loaded on startup):

| Variable | Default | Description |
| :--- | :--- | :--- |
| `CLOUD_MODE` | `hybrid` | Initial cloud topology: `hybrid`, `private`, or `public` |
| `PORT` | `8000` | HTTP listen port (auto-injected by PaaS runtimes) |
| `GRAPHRAG_DB_PATH` | `./backend/data/graphrag.db` | SQLite database file path (e.g. `/tmp/graphrag.db` on ephemeral filesystems) |
| `GRAPHRAG_JWT_SECRET` | — | HS256 JWT signing secret (replace with a high-entropy secret in production) |
| `EXTERNAL_LLM_ENABLED` | `false` | Enable external OpenAI-compatible LLM (enables upstream SSE streaming) |
| `EXTERNAL_LLM_BASE_URL` | `https://api.deepseek.com/v1` | Upstream API base URL (`http://` or `https://` only) |
| `EXTERNAL_LLM_MODEL` | `deepseek-chat` | Upstream model identifier |
| `EXTERNAL_LLM_API_KEY` | — | Upstream API key |

---

## 🧪 Development & Testing

```bash
python -m pytest backend/tests/test_platform.py -v
cd frontend && npm run build
```

GitHub Actions CI ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml)) runs both backend tests and frontend production build on every push and pull request targeting `main`.

---

## 🗺 Roadmap

- [ ] Pluggable storage backends (`PostgreSQL + pgvector`, `Qdrant`, `Neo4j`)
- [ ] Distributed Redis Cluster token-bucket limiter and semantic cache
- [ ] Celery / Redis Streams async ingestion worker queue
- [ ] OpenTelemetry collector integration and Grafana dashboard templates
- [ ] Document-level ACL enforcement and incremental entity deduplication

---

## 🤝 Contributing

1. Fork the repository and create a branch (`git checkout -b feat/your-feature`).
2. Add or update tests and confirm `pytest` and `npm run build` pass.
3. Open a Pull Request describing your changes and verification steps.

---

## 📄 License

Distributed under the [MIT License](./LICENSE).
