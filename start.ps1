# 一键启动 智枢 GraphRAG 企业级 AI 应用 Demo（后端 8000 + 前端 5173）
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "启动后端 FastAPI (http://127.0.0.1:8000)..." -ForegroundColor Cyan
Start-Process -FilePath "python" -ArgumentList "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000" -WorkingDirectory "$root\backend"
Write-Host "启动前端 Vite (http://127.0.0.1:5173)..." -ForegroundColor Cyan
Start-Process -FilePath "npm.cmd" -ArgumentList "run", "dev" -WorkingDirectory "$root\frontend"
Write-Host "已启动，请在浏览器访问 http://127.0.0.1:5173" -ForegroundColor Green
