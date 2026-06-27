# yq-workflow

云渠(yunqu)研发流程工具集 monorepo。

## 结构

- `packages/openapi` — `@yq-workflow/openapi`：Teambition + GitLab Open API 共享客户端(TypeScript),供各 app 导入。
- `apps/plugin` — `@yq-workflow/plugin`：Claude Code 研发 agent 插件(构建后零 install 分发)。
- `apps/webhook` — `@yq-workflow/webhook`：GitLab MR 合并 → Teambition 状态联动服务(fastify + systemd)。

## 配置(凭证统一管理)

开发机全局共享一份 `~/.yq-workflow/secrets.json`;服务器生产用环境变量 `YQ_WORKFLOW_CONFIG=<path>` 指向独立凭证文件。

```json
{
  "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },
  "gitlab": { "TOKEN": "", "API_BASE": "http://10.0.0.110/api/v4" }
}
```

## 常用命令

```bash
pnpm install          # 装依赖
pnpm typecheck        # 全员类型检查(tsc --noEmit)
pnpm build            # 构建 plugin + webhook 产物
pnpm test             # 跑全部测试
pnpm verify           # 各包自校验(plugin: build+gitdiff+test)
```
