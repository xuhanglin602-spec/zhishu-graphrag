# 简历编写与技术面试应答指南 · 智枢 GraphRAG

本文档所有技术点、算法公式与功能描述均与当前仓库代码 **100% 对应**，可在面试中被随时现场演示和代码走查。

---

## 一、简历项目描述模板（直接可用）

**项目名称**：智枢 GraphRAG — 企业级多租户 AI 知识与应用平台  
**技术栈**：Python / FastAPI / SQLite (WAL) / NetworkX / scikit-learn (TF-IDF + TruncatedSVD) / jieba / PyJWT / pypdfium2 / React 19 / TypeScript / Tailwind CSS / Docker / pytest

**项目简介**：  
独立设计并实现面向企业多租户场景的 GraphRAG 知识问答与应用平台，完整落地 **应用场景、集成平台、作业平台、管控平台、模型平台** 五层架构，打通文档解析入库、混合图谱检索、分层模型路由、网关限流治理、Prometheus 可观测与四层基线回归闭环。

**核心工作与亮点（STAR 表达，推荐精选 4–5 条写入简历）**：
1. **多路混合检索引擎与图谱增强（GraphRAG）**：设计并实现「稠密语义向量（TF-IDF + TruncatedSVD + L2 归一化）+ Okapi BM25 词法召回 + NetworkX Personalized PageRank（PPR）子图召回」三路并发检索架构；通过加权 **RRF（倒数排名融合）+ 多特征交叉重排**（覆盖率、实体中心性）统一排序，支持在线切换降级开关对比纯向量与混合召回效果。
2. **异步知识入库与 Louvain 社区构图流水线**：基于 `pypdfium2` / `python-docx` / Markdown 实现多格式真实解析与结构感知滑窗重叠切片；结合 `jieba.posseg` 与句法动词规则完成实体关系三元组抽取，入库后触发 **Louvain 社区检测** 动态更新图存储并合成基于 PageRank 的社区高层摘要，全量数据持久化至 **SQLite WAL**。
3. **企业级 API 网关、多租户隔离与容灾治理**：实现 HS256 **JWT Bearer** 与 `sk-*` API Key 双轨鉴权及三级 RBAC（平台超管/租户管理员/普通成员）权限矩阵；自研线程安全**连续补充令牌桶限流器**（超限返回 `HTTP 429`、`X-RateLimit-*` 与 `Retry-After`）；实现分租户隔离的 **LRU + TTL 语义缓存**（余弦相似度 ≥ 0.93 命中零 Token 返回），杜绝跨租户数据与缓存串扰。
4. **分层模型路由与全链路可观测**：设计支持 L1 快反 / L2 均衡 / L3 推理 / 私有旗舰四档模型的动态路由器，综合查询复杂度、租户敏感级、公/私/混合云部署边界及应急熔断开关（`force_fast_llm`）做出实时决策；实现 SSE 流式问答（`meta → delta → done`）、全链路 Span 瀑布图与标准 Prometheus `/metrics` 导出。
5. **四层自动化评测与工程交付**：构建零硬编码的四层评测体系（L1 `Recall@5`/图谱命中率、L2 `MRR@5`/分级 `NDCG@5`、L3 词元支撑忠实度/相关性、L4 `P95` 延迟与千次成本），支持基线推广与图谱降级劣化告警（`REGRESSION ALERT`）；编写 7 组隔离数据库的 `pytest` 集成测试并提供多阶段 `Dockerfile` / `docker-compose.yml` 一键部署。

---

## 二、高频深挖面试 Q&A（8 题）

### Q1：你的 GraphRAG 和普通 RAG 相比，图谱召回具体是怎么算的？
- **答**：在 `backend/graph_engine.py` 中，首先做实体链接（精确子串 + `jieba` 分词重叠 + 摘要语义重叠），构建个性化锚点权重向量；然后在租户独立的 `NetworkX` 图上执行 **Personalized PageRank（$\alpha=0.82$）**，把权重沿多跳边扩散到关联实体；随后提取 Top 节点的诱导子图与 Louvain 社区摘要，并将实体 PPR 分数通过 `doc_ids` 映射回溯源切片。这样即使用户提问涉及跨文档的多跳关系（例如“延迟毛刺和图存储与异步任务的关系”），图谱路径也能把间接证据拉进候选集。

### Q2：为什么融合排序要用 RRF 而不是直接把向量分、BM25 分和图谱分相加？
- **答**：三路召回的分数分布与量纲完全不同（余弦相似度在 `[0,1]`，BM25 无界且受文档长度影响，PPR 是概率质量总和为 1）。直接线性相加容易被某一路的长尾高分主导。我在 `backend/retrieval.py` 中先做第一阶段**加权倒数排名融合** $\sum \frac{w_m}{12 + r_m(d)}$ 消除量纲差异，再做第二阶段多特征交叉重排（结合归一化 BM25、稠密余弦、词元覆盖率和节点 PageRank 中心性），兼顾稳健性与排序精度。

### Q3：你没有接外部 GPU 向量库，那本地“稠密向量”和“Embedding 相似度”是真的吗？
- **答**：是真实数学计算的语义向量，不是伪随机数或哈希。`backend/retrieval.py` 使用 `jieba.lcut_for_search` + `TfidfVectorizer(ngram_range=(1,2))` + **`TruncatedSVD` (LSA)** 做低维语义投影并做 L2 归一化，对小语料库做了 `k = min(target_dim, n_samples - 1, n_features - 1)` 的安全裁剪。这套实现零依赖、可复现，适合离线演示和 CI 回归；同时在接口设计上完全兼容外接 BGE-M3 / OpenAI `/embeddings` 与 Qdrant/pgvector。

### Q4：多租户隔离具体隔离了哪些层面？怎么防止跨租户缓存泄露？
- **答**：隔离了四个层面：
  1. **数据层**：SQLite `documents` / `graph_state` / `traces` / `eval_runs` 均按 `tenant_id` 建立索引并在查询层强过滤；
  2. **索引层**：每个租户独立维护 `TenantVectorIndex` 与 `TenantGraphEngine` 实例；
  3. **缓存层**：`TenantSemanticCache` 以 `tenant_id` 为一级桶隔离，语义相似度匹配（余弦 ≥ 0.93）严格限定在同一租户桶内；
  4. **鉴权与资源层**：网关从 JWT / API Key / Header 解析身份，并按租户独立配置令牌桶 RPM 配额与月度预算。`test_multitenant_isolation_and_semantic_cache` 专门验证了相同问题在 `tenant-fin` 命中缓存后，切到 `tenant-star` 绝不会命中。

### Q5：你的令牌桶限流和滑动窗口有什么区别？并发下怎么保证安全？
- **答**：`backend/gateway.py` 实现的是**连续补充令牌桶**（Token Bucket），记录每个租户上次补充时间戳和浮点令牌数，每次请求按 `elapsed * (rpm / 60.0)` 补充至上限 `capacity`，允许合理突发同时保证长期平均速率受控；内部使用 `threading.RLock()` 保证多线程安全；被拒时精确计算 `Retry-After` 秒数并返回 `X-RateLimit-Limit` / `X-RateLimit-Remaining`。生产多副本部署时可平滑替换为 Redis Lua 脚本令牌桶。

### Q6：评测平台的 `Faithfulness` 和 `NDCG@5` 会不会是写死的假数字？
- **答**：没有任何硬编码结果。`backend/evaluation.py` 会真实调用检索引擎、路由器和合成器跑完租户的 `eval_cases`：
  - `NDCG@5` 按**分级相关性**真实计算 DCG/IDCG（命中精确目标切片 `expected_chunk` 得 2 分，同文档得 1 分）；
  - `Faithfulness` 对生成回答按句拆分，计算每个陈述句的 `jieba` 实词在引用证据中的覆盖比例；
  - `Answer Relevance` 结合标准答案 `key_facts` 覆盖率与查询-回答的真实 LSA 余弦相似度；
  - `P95` 延迟为实测本地检索耗时叠加路由模型档位估算生成耗时（离线无 GPU 场景下反映 L1/L2/L3 模型切换趋势）。
  在测试 `test_real_eval_regression_detects_graph_degradation` 中，关闭 `enable_graph_recall` 后，`graph_hit_rate` 真实跌为 `0.0` 并自动触发 `REGRESSION ALERT`。

### Q7：如果面试官问“高并发场景下你的 SQLite 和进程内图引擎有哪些瓶颈？怎么演进？”
- **答**：主动坦诚架构演进路线是高级工程思维的体现：
  1. **存储层**：SQLite WAL 适合单机中小规模，多实例部署时替换为 PostgreSQL + `pgvector` / Qdrant（向量）+ Neo4j（图存储）；
  2. **缓存与限流**：将 `TenantSemanticCache` 和 `TokenBucketRateLimiter` 下沉到 Redis Cluster（使用 Lua 脚本保证令牌扣减原子性）；
  3. **异步任务**：将 FastAPI 进程内 `asyncio.create_task` 升级为 Celery / Redis Stream / Kafka 任务队列，实现文档解析与 LLM 构图的削峰填谷与死信重试；
  4. **可观测**：将 Prometheus 拉取模式与 OpenTelemetry Collector 对接，接入 Jaeger / Grafana 实现分布式 Trace 联动。

### Q8：JWT 鉴权这里如果客户端同时传了伪造的 `X-Tenant-Id` 和合法 JWT，你的网关听谁的？
- **答**：在 `backend/main.py` 的 `resolve_identity` 中，只要请求携带 `Authorization: Bearer <token>`，网关会**优先验签 JWT 或反查 API Key**，并以令牌签名内的 `tenant_id` 和 `role` 覆盖任何外部 Header，防止水平越权与角色伪造；无效或过期令牌直接返回 `HTTP 401`。该行为在 `test_rbac_three_roles_and_jwt_auth` 中有专门断言验证。
