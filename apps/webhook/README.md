# @yq-workflow/webhook

GitLab MR 合并 → Teambition 任务状态联动服务。

## 功能

- 监听 GitLab Merge Request 合并事件
- 从 MR 标题提取 Teambition 短编号（如 `LTNQ-1234`）
- 自动按任务类型（缺陷/任务）流转到对应状态
- 按 MR 提交者映射 Teambition 操作人（`userMap`）
- 幂等处理（相同 MR 不会重复流转）

## 本地开发

```bash
pnpm install
pnpm --filter @yq-workflow/webhook dev    # 热重载开发
pnpm --filter @yq-workflow/webhook test   # 运行测试
```

配置文件：复制 `config.example.json` 为 `config.local.json` 并填写凭证。

## 部署（Docker）

> 服务器只需安装 Docker，无需 Node.js，不受系统 glibc 版本限制。

### 一键部署

```bash
# 开发机执行（构建 + 上传 + 远程部署）
pnpm --filter @yq-workflow/webhook deploy -- <server>

# 或直接
bash apps/webhook/deploy/deploy.sh <server>

# 强制重新构建镜像
bash apps/webhook/deploy/deploy.sh <server> --build
```

首次部署脚本会提示填写 `config.local.json`，填好后再次执行即可启动。

### 更新部署

```bash
bash apps/webhook/deploy/deploy.sh <server> --build
```

### 卸载

```bash
cd ~/gitlab-webhook
docker compose down
docker rmi gitlab-webhook:0.1.0
cd ~ && rm -rf gitlab-webhook
```

### 运维

```bash
docker compose logs -f          # 实时日志
docker compose restart          # 重启
docker compose ps               # 状态
```

### 配置管理 CLI

> 修改配置后需重启容器生效：`docker compose restart`

`webhook-cli` 已自动注册到 PATH，可在任意目录使用：

```bash
webhook-cli show                                    # 查看全量配置（脱敏）
webhook-cli get teambition.OPERATOR_ID              # 获取单个字段
webhook-cli set teambition.APP_ID xxx               # 设置字段
webhook-cli set requireToken false                  # 设置 boolean
webhook-cli usermap                                 # 列出用户映射
webhook-cli usermap add 10 tb-user-aaa              # 添加映射
webhook-cli usermap remove 10                       # 删除映射
```

> 默认部署目录为 `~/gitlab-webhook`，可通过环境变量 `WEBHOOK_DIR` 覆盖。

### 目录结构

```
~/gitlab-webhook/
  docker-compose.yml
  config.local.json       # 你的配置（挂载进容器）
  data/                   # 幂等记录（挂载进容器，持久化）
```

## 配置说明

配置文件 `config.local.json` 完整字段：

```json
{
  "port": 3000,
  "requireToken": true,
  "gitlab": {
    "webhookSecret": "<GitLab webhook Secret Token>"
  },
  "teambition": {
    "APP_ID": "",
    "APP_SECRET": "",
    "ORG_ID": "",
    "OPERATOR_ID": ""
  },
  "statusNames": {
    "defect": "已修复未打包",
    "task": "开发完成"
  },
  "tfsUpdateNote": "MR 已合并，自动流转",
  "userMap": {
    "<gitlab-user-id>": "<teambition-user-id>"
  }
}
```

| 字段                     | 说明                                                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------------------- |
| `port`                   | 监听端口（默认 3000）                                                                                     |
| `requireToken`           | 是否校验 `X-Gitlab-Token`（默认 true）                                                                    |
| `gitlab.webhookSecret`   | GitLab webhook 配置页设置的 Secret Token                                                                  |
| `teambition.*`           | Teambition Open API 凭证                                                                                  |
| `teambition.OPERATOR_ID` | 默认操作人（`userMap` 未命中时回退到此值）                                                                |
| `statusNames.defect`     | 缺陷类型流转目标状态名                                                                                    |
| `statusNames.task`       | 任务类型流转目标状态名                                                                                    |
| `tfsUpdateNote`          | 流转时附带的说明文字                                                                                      |
| `userMap`                | **GitLab user ID → Teambition user ID 映射**，MR 合并时按提交者动态设置操作人；未配置则使用 `OPERATOR_ID` |

### userMap 配置

在 GitLab 用户头像设置中可以找到用户 ID（数字）。Teambition user ID 从管理后台获取。

```json
{
  "userMap": {
    "10": "tb-user-aaa",
    "25": "tb-user-bbb"
  }
}
```

- MR 合并时，从 webhook payload 的 `user.id` 查找映射
- 命中则该用户作为 Teambition 操作人执行流转
- 未命中则回退到 `teambition.OPERATOR_ID`

> 失败的任务不会阻断其他任务，也不返回 5xx（避免 GitLab 无意义重试）；失败明细在响应体与日志中。

## 健康检查

`GET /healthz` → `{ "status": "ok" }`

## 工作流

```
MR 合并
  → 校验 X-Gitlab-Token
  → 判定为 merge 事件 + state=merged
  → 幂等检查（projectId:mrIid:mergeCommitSha）
  → 解析标题 LTNQ-XXXX
  → userMap 查 GitLab user id → Teambition 操作人
  → getTaskDetail 取 sfcId → searchScenarioFieldConfig 反查 icon（bug=缺陷 / task=任务）
  → 按类型定目标状态名 → listTaskTfs 按名换 id → updateTaskTfs 流转
  → 200 + 处理摘要
```

## GitLab 侧配置

项目 Settings → Webhooks：

- URL：`http://<服务器内网IP>:<port>/webhook`
- Trigger：勾选 **Merge request events**
- Secret Token：填写与 `config.local.json` 的 `gitlab.webhookSecret` 一致的值
