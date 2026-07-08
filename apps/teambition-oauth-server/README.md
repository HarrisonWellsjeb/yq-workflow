# teambition-oauth-server

Teambition OAuth token 兑换服务（无状态）。持有 APP_SECRET，提供 code→token 兑换和 token 刷新两个端点。CLI 本地完成 SSO 登录后调此服务换 token。

## 端点

| 方法 | 路径           | 入参             | 出参                                             |
| ---- | -------------- | ---------------- | ------------------------------------------------ |
| POST | /auth/exchange | `{code}`         | `{accessToken, refreshToken, userId, expiresIn}` |
| POST | /auth/refresh  | `{refreshToken}` | `{accessToken, expiresIn}`                       |
| GET  | /healthz       | -                | `{status:"ok"}`                                  |

## 部署

```sh
# 构建
pnpm --filter @yq-workflow/teambition-oauth-server build

# Docker
export TB_APP_ID=xxx
export TB_APP_SECRET=xxx
docker compose up -d
```

环境变量：`TB_APP_ID`（必填）、`TB_APP_SECRET`（必填）、`TB_API_BASE`（默认 `https://open.teambition.com/api`）、`PORT`（默认 3001）。

## 开发

- `pnpm test` — 跑 `test/*.test.ts`。
- `pnpm typecheck` — tsc 类型检查。
- `pnpm build` — esbuild 打包到 `dist/`。
