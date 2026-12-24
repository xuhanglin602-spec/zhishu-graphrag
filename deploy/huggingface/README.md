---
title: Zhishu GraphRAG
emoji: "🕸️"
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 8000
pinned: false
license: mit
short_description: Enterprise Multi-Tenant GraphRAG Platform
---

# 智枢 GraphRAG · Zhishu GraphRAG

开箱即用的企业级多租户 AI 知识库与 GraphRAG 应用平台，完整覆盖 **应用场景、集成平台、作业平台、管控平台、模型平台** 五层架构。

- **零外部依赖在线体验**：内置 `jieba` + Okapi BM25 + `TF-IDF/TruncatedSVD` LSA 向量 + `NetworkX` Personalized PageRank / Louvain 社区发现 + 加权 RRF 交叉精排，无需 API Key 即可完整交互。
- **预置三租户隔离环境**：`tenant-star`（星辰数科）、`tenant-fin`（华鼎金融 · 高敏私有策略）、`tenant-mfg`（云帆制造）。
- **完整工程治理**：HS256 JWT / `sk-*` API Key 鉴权、三级 RBAC、令牌桶限流（`HTTP 429`）、Prometheus `/metrics`、SSE 流式问答与 L1–L4 自动化评测基线回归。

---

**Source Code & Documentation**: [github.com/xuhanglin602-spec/zhishu-graphrag](https://github.com/xuhanglin602-spec/zhishu-graphrag)

Self-hosted enterprise multi-tenant GraphRAG platform with hybrid vector + BM25 + Personalized PageRank retrieval, Louvain community detection, API gateway governance, observability, and 4-tier evaluation regression gating.
