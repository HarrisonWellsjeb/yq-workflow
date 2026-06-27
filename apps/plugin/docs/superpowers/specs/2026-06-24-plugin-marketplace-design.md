# yunqudev 插件市场（marketplace）设计

- 日期：2026-06-24
- 作者：Harrison Wells
- 状态：已确认，待实现

## 1. 背景与目标

`yunqudev` 是一个 Claude Code 研发 agent 插件，集成 Teambition（任务管理）与 GitLab（MR 流程），提供 commit / branch / mr / start / code-review-expert 等 skill 与若干 hook。插件本身已具备发布条件，本设计解决的是**如何把它分发给团队**。

目标：在当前仓库内创建一个 Claude Code 插件市场（marketplace），让团队成员能通过 `/plugin marketplace add <gitlab-url>` + `/plugin install yunqudev@yunqudev-marketplace` 一键安装，并支持版本管理与更新。

## 2. 关键决策

| 维度       | 决定                   | 说明                                                                 |
| ---------- | ---------------------- | -------------------------------------------------------------------- |
| 市场结构   | 当前仓库即市场         | plugin 留在仓库根目录，新增 `marketplace.json` 即可                  |
| 市场名称   | `yunqudev-marketplace` | kebab-case，安装命令 `/plugin install yunqudev@yunqudev-marketplace` |
| 安装方式   | 仅手动安装             | 不在 `.claude/settings.json` 配置 `extraKnownMarketplaces`           |
| owner.name | Harrison Wells         | 与 `plugin.json` 的 author 保持一致                                  |
| 版本策略   | 保留显式版本           | 沿用 `plugin.json` 的 `version: "1.0.0"`，发布新版本时手动 bump      |

## 3. 架构与改动范围

当前仓库根目录既是 plugin 源（`.claude-plugin/plugin.json` + 根目录的 `skills/`、`hooks/`、`scripts/`、`utils/`）。方案做法是**仅新增一个文件** `.claude-plugin/marketplace.json`，使该仓库同时充当 marketplace；plugin 条目用 `source: "./"` 指向仓库根。

```
yunqudev-plugin/                      # 仓库根 = marketplace 根 = plugin 根
├── .claude-plugin/
│   ├── marketplace.json              # 【新增】市场清单
│   └── plugin.json                   # 【不动】插件清单（strict 模式下为权威）
├── skills/                           # 【不动】commit / branch / mr / start / code-review-expert
├── hooks/                            # 【不动】hooks.json + allow-plugin-internals.mjs
├── scripts/                          # 【不动】
├── utils/                            # 【不动】
├── .claude/settings.local.json       # 【不动】本地开发权限，不影响发布
└── ...
```

改动面：仅新增 1 个文件，零文件移动、零路径调整。

## 4. marketplace.json 内容

```json
{
  "name": "yunqudev-marketplace",
  "owner": {
    "name": "Harrison Wells"
  },
  "description": "yunqu 研发 agent 插件市场",
  "plugins": [
    {
      "name": "yunqudev",
      "source": "./",
      "description": "yunqu 研发 agent 插件：集成 Teambition 任务管理与 GitLab MR 流程"
    }
  ]
}
```

设计要点：

- `owner.name` 沿用 `plugin.json` 的 author "Harrison Wells"；`email` 留空，后续如需可补。
- plugin 条目只写 `name + source + description`，其余（version、author）由 `plugin.json` 在 strict 模式下权威提供，避免双源不一致。
- 不写 `$schema` 字段：官方 schema URL 当前返回 404（见 [anthropics/claude-code#9686](https://github.com/anthropics/claude-code/issues/9686)），引用它会误导；本地以 `/plugin validate` 校验为准。

## 5. 组件自动发现（无需配置）

`source: "./"` 下，Claude Code 默认从 plugin 根（仓库根）自动加载：

- `skills/` → commit、branch、mr、start、code-review-expert 共 5 个 skill。
- `hooks/hooks.json` → UserPromptExpansion（`/start`）、PreToolUse（放行插件内部操作）、SessionStart（checkConfig）三类钩子。
- `${CLAUDE_PLUGIN_ROOT}` 已在 `hooks/hooks.json` 与各 scripts 中正确使用，安装到 cache 后路径仍然有效。

strict 模式默认 `true`，`plugin.json` 为权威，marketplace entry 仅作补充——现有组件零改动即可被识别。

## 6. 版本策略

`plugin.json` 已有 `"version": "1.0.0"`。按官方版本解析规则（`plugin.json` 的 version 优先于 marketplace entry，最后才回退 git commit SHA），插件会被 pin 到 `1.0.0`，**用户仅在 version 字段变化时收到更新**。

- 保留显式版本：团队安装时看到明确版本号、升级节奏可控。
- 发布新版本流程：修改 `plugin.json` 的 `version`（如 `1.0.0 → 1.1.0`）→ 提交推送 → 成员执行 `/plugin marketplace update`。

## 7. 发布与安装流程

```bash
# 发布方：提交并推送（私有 GitLab）
git add .claude-plugin/marketplace.json
git commit -m "feat: 新增 marketplace.json，启用插件市场分发"
git push origin master

# 团队成员安装（一次性）
/plugin marketplace add git@yunqutech.gitlab.com:jie.bao/yunqudev-plugin.git
/plugin install yunqudev@yunqudev-marketplace

# 后续更新
/plugin marketplace update yunqudev-marketplace
```

私有仓库凭据说明：

- 手动安装 / 手动更新走成员本机已有 git 凭据（macOS Keychain、SSH agent）即可，与终端一致。
- 若要启用**后台自动更新**，需在成员环境中设置 `GITLAB_TOKEN`（或 `GL_TOKEN`），令牌需至少具备 `read_repository` 权限。

## 8. 验证

提交后分两步验证：

1. 语法与结构校验：从仓库根执行 `/plugin validate .`，检查 marketplace.json 的 schema、重复插件名、source 路径穿越、与各 `plugin.json` 的版本一致性。
2. 本地试装：`/plugin marketplace add ./` 后 `/plugin install yunqudev@yunqudev-marketplace`，确认 5 个 skill 与 hooks 全部加载、`/start` 与 SessionStart 钩子正常触发。

## 9. 非目标（YAGNI）

- 不做多 plugin 子目录化（`plugins/<name>/`）——目前仅一个 plugin，需要时再演进。
- 不配置团队自动安装（`extraKnownMarketplaces`）——本期采用手动安装。
- 不新建独立 marketplace 仓库——当前仓库即市场已满足分发需求。
- 不实现 release channel（stable/latest 双市场）——单内部市场足够。
