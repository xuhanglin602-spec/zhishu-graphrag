# 智枢 GraphRAG · 企业级多租户 AI 知识与应用平台

面向 **简历展示与工程面试验证** 的全栈 GraphRAG 平台实现。项目严格按照企业级 AI 平台五层架构设计（**应用场景 / 集成平台 / 作业平台 / 管控平台 / 模型平台**），拒绝“纯前端模拟 Demo”和“伪造硬编码指标”，在零外部 GPU / API Key 依赖的本地环境下跑通完整的真实检索、图谱算法、持久化存储、安全网关、流式输出、文件解析与四层回归评测闭环。

---

## 1. 五大平台架构映射

| 架构层 | 核心模块 | 真实工程实现 |
| :--- | :--- | :--- |
| **应用场景（用户端）** | 知识问答 / 多轮对话 / 文档检索 / 关系查询 / 辅助运营 | `POST /api/app/qa/stream`（SSE 流式推送 `meta→delta→done`）、多轮意图改写、三路分数对比（向量 / BM25 / 图谱PPR / 精排）、NetworkX 多跳路径穿透、运营周报与知识盲区洞察 |
| **集成平台** | API 网关（鉴权 / 租户路由 / 限流）/ 管理端 / 用户端 / 第三方对接 | HS256 JWT（`PyJWT`）与 `sk-*` API Key 双鉴权、连续补充令牌桶限流（返回 `HTTP 429`、`X-RateLimit-*`、`Retry-After`）、OpenAI 兼容接口 `POST /v1/chat/completions`、Webhook 回调日志 |
| **作业平台** | 检索引擎 / 图谱平台 / 异步任务 / 评测平台 | Okapi BM25 + TF-IDF/TruncatedSVD LSA 稠密向量 + NetworkX **Personalized PageRank** + 加权 RRF 多特征重排；`pypdfium2` / `python-docx` / MD 真实解析 + 滑窗切片 + `jieba.posseg` NER/RE + **Louvain** 社区重聚类；四层真实计算评测与基线推广 |
| **管控平台** | 多租户隔离 / 三角色权限 / Trace 与成本 / 降级开关 / 三云部署 | SQLite WAL 分租户持久化、LRU+TTL 隔离语义缓存（余弦相似度 ≥ 0.93）、`super_admin` / `tenant_admin` / `member` 三角色 RBAC 拦截、Span 瀑布图、`GET /metrics` Prometheus 指标、5 项动态 Feature Flag、公有云/私有云/混合云策略边界 |
| **模型平台** | 对话 LLM 分层路由 / 嵌入模型 / 抽取 LLM | L1 快反 / L2 均衡 / L3 推理 / 私有旗舰动态路由（受复杂度评分、租户敏感级、云模式与熔断开关共同驱动）、LSA 稠密向量相似度实验台、在线实体关系抽取与一键落图，支持外接 OpenAI 兼容大模型 API |

---

## 2. 核心算法与数据结构

1. **混合召回（Hybrid Retrieval）**
   - **词法召回**：`jieba.lcut_for_search` + 技术编号正则保留 + 纯 Python **Okapi BM25**（$k_1=1.5, b=0.75$）。
   - **语义向量召回**：`TfidfVectorizer(ngram_range=(1,2))` + `TruncatedSVD` 降维 + L2 归一化稠密向量（小语料自动安全裁剪维度），并融合 TF-IDF 余弦相似度以兼顾稀缺专有名词。
   - **图谱召回**：基于 `NetworkX` 的实体链接 + **Personalized PageRank**（$\alpha=0.82$）计算多跳结构相关性，映射回溯源切片并按 PPR 质量排序社区摘要。
2. **融合精排（RRF + Cross-Feature Rerank）**
   - 第一阶段采用加权倒数排名融合：
     $$\text{RRF}(d) = \frac{w_{\text{dense}}}{k_0 + r_{\text{dense}}(d)} + \frac{w_{\text{bm25}}}{k_0 + r_{\text{bm25}}(d)} + \frac{w_{\text{graph}}}{k_0 + r_{\text{graph}}(d)}, \quad k_0=12$$
   - 第二阶段融合语义余弦、BM25 归一化得分、图谱 PPR 得分、查询词覆盖率与节点 PageRank 中心性输出最终置信度。
3. **图谱构建与社区发现**
   - `jieba.posseg` 词性标注 + 领域正则 + 句内动词关系抽取三元组。
   - 提交图谱时触发 **Louvain 社区检测**（`nx.community.louvain_communities`），并按社区内节点 PageRank 排序生成结构化社区摘要。
4. **四层真实计算评测（Zero Hardcoded Scores）**
   - **L1 召回层**：`Recall@5`、`图谱实体命中率`。
   - **L2 排序层**：`MRR@5`、分级 `NDCG@5`（精确命中目标切片记 2 分，同文档记 1 分）。
   - **L3 生成层**：基于引用切片词元支撑度的 `Faithfulness`（忠实度）、结合 `key_facts` 覆盖率与语义余弦的 `Answer Relevance`。
   - **L4 系统层**：实测 `P95` 延迟与基于真实 Token 的千次调用成本。

---

## 3. 目录结构

```text
d:/项目1/
├── backend/
│   ├── main.py              # FastAPI 路由入口、鉴权中间件、SSE 流、Prometheus 与单容器 SPA 托管
│   ├── engine.py            # PlatformState 总控编排层
│   ├── storage.py           # SQLite WAL 多租户持久化 & LRU+TTL 隔离语义缓存
│   ├── retrieval.py         # jieba 分词、Okapi BM25、TF-IDF/SVD 稠密向量与 RRF 融合精排
│   ├── graph_engine.py      # NetworkX 有向图、Personalized PageRank、路径搜索、NER/RE 与 Louvain 聚类
│   ├── pipeline.py          # PDF/DOCX/MD/TXT 真实解析与结构感知滑窗重叠切片
│   ├── evaluation.py        # L1-L4 真实指标计算与基线回归门禁
│   ├── gateway.py           # HS256 JWT 签发/校验、连续补充令牌桶限流、Prometheus 导出
│   ├── seed_data.py         # 3 个行业租户（星辰数科/华鼎金融/云帆制造）种子语料与评测集
│   ├── requirements.txt
│   └── tests/test_platform.py  # 7 组端到端隔离 pytest 自动化测试
├── frontend/
│   ├── src/
│   │   ├── App.tsx          # 全局顶栏（租户/三角色/云形态）与侧边导航
│   │   ├── components/GraphCanvas.tsx  # 交互式社区着色知识图谱画布
│   │   └── views/           # Architecture / Scenarios / Integration / Workbench / Governance / Models
├── docs/
│   └── RESUME_GUIDE.md      # 简历 STAR 写法与 8 个高频深挖面试 Q&A
├── Dockerfile               # 前后端多阶段构建镜像
├── docker-compose.yml       # 一键容器化部署与健康检查
├── .env.example
└── start.ps1                # Windows 本地一键启动脚本
```

---

## 4. 快速启动与测试

### 本地开发启动
```powershell
# 后端 (http://127.0.0.1:8000)
cd backend
python -m uvicorn main:app --host 127.0.0.1 --port 8000

# 前端 (http://127.0.0.1:5173)
cd frontend
npm.cmd run dev
```
或直接运行根目录 `start.ps1`。

### 自动化测试与构建
```powershell
python -m pytest backend/tests/test_platform.py -v
cd frontend; npm.cmd run build
```

### Docker 部署
```bash
docker compose up --build
```
访问 `http://127.0.0.1:8000/`（单容器同时提供 API、Prometheus `/metrics` 与前端控制台）。

---

## 5. 诚实边界说明（面试加分项）

- 内置嵌入与抽取器采用零依赖本地真实算法（`TF-IDF/TruncatedSVD` + `Okapi BM25` + `jieba.posseg` + `NetworkX`），保证在无 GPU/无外网 Key 环境下仍可完整运行、可复现、可压测。
- **外接大模型与向量接口**：在「模型平台 → 对话 LLM」中已预留标准 OpenAI 兼容 API（如 DeepSeek / 通义千问 / OpenAI）动态切换开关，填入 Key 即可无缝升级生成层。
- 若需进一步横向扩展至百万级切片，只需替换 `storage.py` 与 `retrieval.py` 接口为 `PostgreSQL + pgvector/Qdrant + Neo4j + Redis`，上层编排与 API 契约保持不变。
