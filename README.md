<div align="center">

# 智枢 GraphRAG

**企业级多租户 AI 知识库与 GraphRAG 应用平台**

[![CI](https://github.com/xuhanglin602-spec/zhishu-graphrag/actions/workflows/ci.yml/badge.svg)](https://github.com/xuhanglin602-spec/zhishu-graphrag/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=0F172A)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](./Dockerfile)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[简体中文](./README.md) · [English](./README_EN.md) · [架构设计文档](./docs/ARCHITECTURE.md)

</div>

<details open>
<summary><b>目录</b></summary>

- [项目简介](#-项目简介)
- [核心特性](#-核心特性)
- [系统架构](#-系统架构)
- [快速开始](#-快速开始)
- [OpenAI 兼容接口调用](#-openai-兼容接口调用)
- [核心 API 一览](#-核心-api-一览)
- [环境变量配置](#-环境变量配置)
- [开发与测试](#-开发与测试)
- [路线图](#-路线图)
- [参与贡献](#-参与贡献)
- [开源协议](#-开源协议)

</details>

---

## 💡 项目简介

**智枢 GraphRAG** 是一个开箱即用的企业级多租户知识问答与 GraphRAG 应用平台，覆盖从**多格式文档入库、混合图谱检索、分层模型路由、API 网关治理、全链路可观测到四层自动化评测回归**的完整工程闭环。

平台内置零外部依赖的本地检索与图计算引擎（`jieba` + Okapi BM25 + `TF-IDF/TruncatedSVD` + `NetworkX` Personalized PageRank / Louvain 社区发现 + 加权 RRF 交叉重排），无需 GPU 或云端 API Key 即可完整运行；同时提供标准 **OpenAI 兼容接口** 与外部大模型 **SSE 原生流式透传**，可根据业务需求平滑接入 DeepSeek、通义千问、OpenAI 或私有化推理服务。

---

## ✨ 核心特性

- **多路混合检索引擎（GraphRAG）**
  - 并行执行稠密语义向量召回（`TF-IDF + TruncatedSVD` L2 归一化，支持外接 Embedding）、`Okapi BM25` 词法召回与 `NetworkX Personalized PageRank` 子图召回。
  - 采用加权 **RRF（倒数排名融合）+ 多特征交叉精排**，在界面中直观呈现向量 / BM25 / 图谱 / 精排四维得分与命中子图证据。
- **异步文档解析与自动构图流水线**
  - 支持 `.pdf`（`pypdfium2`）、`.docx`（`python-docx`，含表格提取）、`.md`、`.txt`、`.csv`、`.json` 真实解析与结构感知滑窗重叠切片。
  - 自动执行实体/关系三元组抽取与 **Louvain 社区检测**，动态更新社区摘要与 SQLite WAL 图存储；支持文档删除、孤立节点清理及索引自动重建。
- **企业级多租户隔离与安全网关**
  - 数据、向量索引、图空间、**LRU + TTL 语义缓存**（余弦相似度 ≥ 0.93）及算力配额全维度按租户隔离。
  - 支持 **HS256 JWT Bearer** 与 `sk-*` API Key 双轨鉴权（令牌签名身份强制覆盖请求头防伪造）、三级 RBAC 权限矩阵（`super_admin` / `tenant_admin` / `member`）及线程安全**连续补充令牌桶限流**（返回 `HTTP 429`、`X-RateLimit-*`、`Retry-After`）。
- **分层模型路由与云部署边界**
  - 综合查询复杂度、租户敏感等级、**公有云 / 私有云 / 混合云**部署模式与应急熔断开关（`force_fast_llm`），在 L1 快反 / L2 均衡 / L3 推理 / 私有旗舰模型间动态调度。
  - 支持实时 **SSE 流式问答**（`meta → delta → done`），外接大模型时自动启用上游 Token 级流式透传，并提供结构化 Markdown 与引用角标渲染。
- **可观测性、降级开关与四层评测门禁**
  - 全链路 Span 耗时瀑布图、按模型聚合 Token 与成本统计，并通过 `GET /metrics` 暴露标准 **Prometheus** 指标。
  - 5 项动态 Feature Flag 支持一键演练图谱降级、精排关闭与模型熔断。
  - 内置四层自动化评测（`Recall@5` / 图谱命中率 / `MRR@5` / 分级 `NDCG@5` / 词元支撑忠实度 / 相关性 / `P95` 延迟与成本），支持基线推广与劣化告警。
- **交互式多租户控制台**
  - 涵盖 **架构全景 / 应用场景 / 集成平台 / 作业平台 / 管控平台 / 模型平台** 六大视图，支持社区筛选图谱画布、会话级 JWT 凭证挂载、一键复制回答及三类数据驱动的运营分析报告。

---

## 🔎 系统架构

```mermaid
flowchart TB
    subgraph S["应用场景（用户端）"]
        S1["知识问答 (SSE)"] --- S2["多轮对话"] --- S3["文档检索"] --- S4["关系查询"] --- S5["辅助运营"]
    end

    subgraph I["集成平台"]
        I1["API 网关\nJWT / API Key / 租户路由 / 令牌桶限流"] --- I2["管理端 / 用户端"] --- I3["OpenAI 兼容 /v1 & Webhook"]
    end

    subgraph W["作业平台"]
        W1["检索引擎\n向量 + BM25 + PPR + RRF"] --- W2["图谱平台\nNER/RE · 图存储 · Louvain 摘要"]
        W3["异步任务\n解析 · 切片 · 向量化 · 构图"] --- W4["评测平台\nL1-L4 指标 · 基线回归"]
    end

    subgraph G["管控平台"]
        G1["多租户隔离\n数据/索引/缓存/资源"] --- G2["RBAC 三角色"] --- G3["Trace · 成本 · Prometheus"] --- G4["降级开关 & 三云模式"]
    end

    subgraph M["模型平台"]
        M1["对话 LLM 分层路由"] --- M2["嵌入模型 (LSA)"] --- M3["抽取 LLM (构图/摘要)"]
    end

    S --> I --> W --> G
    W -.-> M
    G -.-> M
```

> 更多关于检索数学公式、SQLite WAL 表结构、安全边界与横向扩展方案的说明，请参阅 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

---

## 🚀 快速开始

### 方式一：Docker Compose（推荐）

```bash
git clone https://github.com/xuhanglin602-spec/zhishu-graphrag.git
cd zhishu-graphrag
cp .env.example .env
docker compose up --build -d
```

启动后访问：
- Web 控制台：`http://127.0.0.1:8000`
- Swagger API 文档：`http://127.0.0.1:8000/docs`
- 健康检查：`http://127.0.0.1:8000/health`
- Prometheus 指标：`http://127.0.0.1:8000/metrics`

### 方式二：本地开发启动

**前置要求**：Python 3.11+、Node.js 20+

```bash
# 1. 启动后端 (http://127.0.0.1:8000)
cd backend
pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload

# 2. 新开终端启动前端 (http://127.0.0.1:5173)
cd frontend
npm install
npm run dev
```

Windows PowerShell 也可在根目录直接执行 `.\start.ps1` 一键拉起前后端。

平台默认预置三个相互隔离的行业租户供体验与联调：
- `tenant-star`（星辰数科 · 企业研发知识库）
- `tenant-fin`（华鼎金融 · 合规风控知识库，高敏私有路由策略）
- `tenant-mfg`（云帆制造 · 设备运维知识库）

### 方式三：一键云端部署（免费在线 Demo）

仓库内置多阶段单容器镜像，默认零外部 API Key 即可启动三租户完整控制台：

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/xuhanglin602-spec/zhishu-graphrag)

- **Hugging Face Spaces（Docker · 免费 2 vCPU / 16 GB）**：已提供 [`deploy/huggingface/README.md`](./deploy/huggingface/README.md) 与手动同步工作流 [`.github/workflows/sync-hf-space.yml`](./.github/workflows/sync-hf-space.yml)。
- **Render Blueprint（自动 HTTPS）**：点击上方按钮读取 [`render.yaml`](./render.yaml) 一键部署。
- 详细步骤与环境变量说明见 [docs/DEPLOY.md](./docs/DEPLOY.md)。

---

## 🔌 OpenAI 兼容接口调用

`POST /v1/chat/completions` 强制要求携带 `Authorization: Bearer <API-Key 或 JWT>`。

```bash
curl -X POST http://127.0.0.1:8000/v1/chat/completions \
  -H "Authorization: Bearer sk-star-prod-9a7f2c" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "auto-tiered-router",
    "messages": [{"role": "user", "content": "API网关如何实现多租户隔离与限流？"}]
  }'
```

```python
from openai import OpenAI

client = OpenAI(
    base_url="http://127.0.0.1:8000/v1",
    api_key="sk-star-prod-9a7f2c",  # 或通过 /api/integration/jwt-issue 签发的 JWT
)

resp = client.chat.completions.create(
    model="auto-tiered-router",
    messages=[{"role": "user", "content": "检索引擎为什么结合向量召回和图谱召回？"}],
)
print(resp.choices[0].message.content)
```

---

## 📡 核心 API 一览

| 平台 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| 系统 | `GET /health` · `GET /metrics` · `GET /api/bootstrap` | 健康检查、Prometheus 指标、全局状态初始化 |
| 应用场景 | `POST /api/app/qa` · `POST /api/app/qa/stream` | 知识问答与 SSE 流式推送（支持多轮上下文改写） |
| 应用场景 | `POST /api/app/search` · `POST /api/app/graph-query` · `POST /api/app/ops-assist` | 三路混合文档检索、多跳路径查询、数据驱动运营报告 |
| 集成平台 | `GET /api/integration/overview` · `POST /api/integration/gateway-probe` | 网关概览与实时令牌桶压测探针 |
| 集成平台 | `POST /api/integration/api-keys` · `POST /api/integration/jwt-issue` | 颁发 `sk-*` 密钥与 HS256 JWT 令牌（含权限防提权校验） |
| 集成平台 | `POST /v1/chat/completions` · `POST /api/integration/webhook-test` | 标准 OpenAI 协议直连与 Webhook 回调测试 |
| 作业平台 | `GET /api/workbench/graph` · `DELETE /api/workbench/documents/{doc_id}` | 租户图谱查询、文档删除与索引/社区自动重建 |
| 作业平台 | `POST /api/workbench/tasks/ingest` · `POST /api/workbench/tasks/upload` | 文本提交或文件上传触发 4 阶段异步入库流水线 |
| 作业平台 | `POST /api/workbench/eval/run` · `POST /api/workbench/eval/promote` | 运行 L1–L4 四层回归评测与基线推广 |
| 管控平台 | `GET /api/governance/overview` · `POST /api/governance/flags` · `POST /api/governance/cloud-mode` | Trace/成本面板、动态降级开关、公/私/混合云切换 |
| 模型平台 | `POST /api/model/route-test` · `POST /api/model/embed-test` · `POST /api/model/extract-test` | 分层路由模拟、语义向量相似度测算、在线 NER/RE 与落图 |

---

## ⚙️ 环境变量配置

复制 `.env.example` 为 `.env` 即可自动加载：

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `CLOUD_MODE` | `hybrid` | 初始部署形态：`hybrid` / `private` / `public` |
| `PORT` | `8000` | HTTP 监听端口（云平台 PaaS 自动注入） |
| `GRAPHRAG_DB_PATH` | `./backend/data/graphrag.db` | SQLite 数据库路径（临时文件系统可设为 `/tmp/graphrag.db`） |
| `GRAPHRAG_JWT_SECRET` | — | HS256 JWT 签名密钥（生产环境务必替换为高熵随机值） |
| `EXTERNAL_LLM_ENABLED` | `false` | 是否启用外部 OpenAI 兼容大模型（开启后 SSE 自动透传上游流） |
| `EXTERNAL_LLM_BASE_URL` | `https://api.deepseek.com/v1` | 上游大模型 API 地址（仅允许 `http://` 或 `https://`） |
| `EXTERNAL_LLM_MODEL` | `deepseek-chat` | 上游模型名称 |
| `EXTERNAL_LLM_API_KEY` | — | 上游模型 API Key |

> **说明**：`CLOUD_MODE` 与 `EXTERNAL_LLM_*` 在首次初始化 SQLite 数据库时生效；如需重置已存在的配置，可通过管控平台界面切换或调用 `POST /api/governance/reset`。

---

## 🧪 开发与测试

```bash
# 运行后端隔离数据库 pytest 集成测试套件
python -m pytest backend/tests/test_platform.py -v

# 前端 TypeScript 类型检查与生产构建
cd frontend && npm run build
```

仓库已配置 [GitHub Actions CI](./.github/workflows/ci.yml)，每次推送至 `main` 或发起 Pull Request 时会自动执行后端测试与前端构建检查。

---

## 🗺 路线图

- [ ] 支持可插拔存储后端：`PostgreSQL + pgvector` / `Qdrant` / `Neo4j`
- [ ] 引入 `Redis Cluster` 分布式令牌桶限流与跨副本语义缓存
- [ ] 接入 Celery / Redis Streams 支持大规模批量异步构图与失败重试
- [ ] 支持 `OpenTelemetry` 分布式链路导出与 Grafana 仪表盘模板
- [ ] 增加文档级 ACL 细粒度权限控制与增量图谱合并去重

---

## 🤝 参与贡献

欢迎通过 Issue 反馈问题或提交 Pull Request：

1. Fork 本仓库并创建特性分支（`git checkout -b feat/your-feature`）
2. 编写或更新对应单元测试，确保 `pytest` 与 `npm run build` 全部通过
3. 提交清晰规范的 Commit 信息并推送分支
4. 发起 Pull Request，描述变更背景、实现要点与验证方式

---

## 📄 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
