# 云端在线演示部署指南

**智枢 GraphRAG** 提供多阶段单容器 [Dockerfile](../Dockerfile)（前后端一体构建、内置 SQLite WAL 与三租户演示数据，**零外部 API Key 即可运行**），支持免费云平台快速上线在线 Demo。

---

## 方案一：Hugging Face Spaces（推荐）

免费档提供 **2 vCPU / 16 GB RAM**，无需绑定信用卡，适合长期展示在线控制台。

### 1. 创建 Docker Space

1. 登录 [Hugging Face Spaces](https://huggingface.co/new-space)。
2. 填写：
   - **Space name**：例如 `zhishu-graphrag`
   - **Select the Space SDK**：选择 **Docker** → **Blank**
   - **Space hardware**：选择 **CPU basic · Free**
   - **Visibility**：**Public**
3. 创建后，在 [Access Tokens](https://huggingface.co/settings/tokens) 生成一个具备 **Write** 权限的 Token。

### 2. 通过 GitHub Actions 一键同步（推荐）

1. 打开 GitHub 仓库 → **Settings → Secrets and variables → Actions**：
   - 在 **Secrets** 中新增 `HF_TOKEN`，值为上一步生成的 Write Token。
   - 在 **Variables** 中新增 `HF_SPACE_ID`，值为 `<你的HF用户名>/zhishu-graphrag`。
2. 打开 **Actions → Sync to Hugging Face Spaces → Run workflow**。
3. 工作流会自动组装纯净发布包（将根目录 `README.md` 替换为带 YAML Frontmatter 的 [`deploy/huggingface/README.md`](../deploy/huggingface/README.md)，并排除 `.github/`）并推送到 Space。
4. 等待 Space 构建完成（约 3–5 分钟），访问地址为：
   ```text
   https://<你的HF用户名>-zhishu-graphrag.hf.space
   ```

> **安全提示**：建议同时在 Hugging Face Space 的 **Settings → Variables and secrets** 中添加高熵随机 `GRAPHRAG_JWT_SECRET`。

### 3. 可选：本地手动推送至 Space

```bash
git clone https://huggingface.co/spaces/<你的HF用户名>/zhishu-graphrag hf-space
# 将项目文件（排除 .git、.github、node_modules、backend/data）复制到 hf-space/
# 并用 deploy/huggingface/README.md 覆盖 hf-space/README.md
cd hf-space
git add .
git commit -m "Deploy zhishu-graphrag"
git push
```

> 本仓库 `Dockerfile` 已按 Hugging Face Spaces 要求配置 **UID 1000 非 root 用户**、`app_port: 8000` 及 `PORT` 动态端口监听。

---

## 方案二：Render Blueprint（一键部署，自动 HTTPS）

仓库根目录已提供 [`render.yaml`](../render.yaml)，可一键拉起单容器 Web Service：

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/xuhanglin602-spec/zhishu-graphrag)

1. 点击上方按钮或访问：
   ```text
   https://render.com/deploy?repo=https://github.com/xuhanglin602-spec/zhishu-graphrag
   ```
2. 登录 Render 后确认 Blueprint 参数（已默认配置 `runtime: docker`、`plan: free`、`healthCheckPath: /health`、`GRAPHRAG_DB_PATH=/tmp/graphrag.db` 及自动生成 `GRAPHRAG_JWT_SECRET`）。
3. 点击 **Apply** 等待构建与健康检查通过，即可获得带 HTTPS 证书的公网 URL。

> **冷启动提示**：Render Free 实例在空闲 15 分钟后会休眠，首次唤醒大约需要 30–50 秒。

---

## 方案三：Docker Compose（自托管服务器）

```bash
git clone https://github.com/xuhanglin602-spec/zhishu-graphrag.git
cd zhishu-graphrag
cp .env.example .env
# 按需编辑 .env 中的 GRAPHRAG_JWT_SECRET 与可选 EXTERNAL_LLM_* 变量
docker compose up --build -d
```

如需接入真实外部大模型（如 DeepSeek、通义千问、OpenAI 兼容接口），可在云平台环境变量或 `.env` 中配置：

```env
EXTERNAL_LLM_ENABLED=true
EXTERNAL_LLM_BASE_URL=https://api.deepseek.com/v1
EXTERNAL_LLM_MODEL=deepseek-chat
EXTERNAL_LLM_API_KEY=<your-api-key>
```

> 在线演示环境默认关闭外部模型调用，如需开启请注意配置 API 账单限额与网关 RPM 配额。

---

## 上线后检查与展示清单

1. **接口自检**：
   - `GET /health` 返回 `{"status":"ok","version":"2.0.0","storage":"sqlite-wal","tenants":3}`（支持 `HEAD` 探针）
   - `GET /metrics` 返回标准 Prometheus 指标文本
   - 打开首页切换租户并验证流式问答、图谱筛选及评测基线回归
2. **回填仓库入口**：
   - 将公网 Demo 链接填入 GitHub 仓库右侧 **About → Website**
   - 在 `README.md` / `README_EN.md` 顶部补充 Live Demo 徽章链接
