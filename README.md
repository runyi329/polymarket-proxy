# polymarket-proxy

Cloudflare Worker，用于代理 Polymarket Gamma API，供腾讯云服务器调用。

## 接口

- `GET /events?coin=BTC&limit=30` — 获取 BTC 相关预测事件
- `GET /events?coin=ETH&limit=30` — 获取 ETH 相关预测事件
- `GET /health` — 健康检查

## 部署

通过 GitHub Actions 自动部署，需要在仓库 Settings → Secrets 中配置：

- `CF_API_TOKEN`：Cloudflare API Token（需要 Workers 编辑权限）
- `CF_ACCOUNT_ID`：Cloudflare 账户 ID
