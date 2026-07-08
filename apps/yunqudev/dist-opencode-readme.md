# yunqudev-plugin

yunqu 研发 agent 插件（opencode）：集成 Teambition 任务管理与 GitLab MR 流程。给定一个 Teambition 任务，插件按 8 步状态机推进开发流程（拉任务 → 切分支 → 编码 → 提交 → 提 MR → 回写 Teambition）。

## 安装

在 opencode 会话里粘贴下面这句话，opencode 会自动完成安装：

```
Fetch and follow instructions from http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin/-/raw/main/INSTALL.md
```

opencode 会读取 INSTALL.md，自动写入 `opencode.json` 的 plugin 配置。完成后重启 opencode 即可。

> pin 特定版本：把 URL 末尾加 `#v3.0.0`，如 `...yunqudev-plugin.git#v3.0.0`（默认拉 main 最新）。

## 手动安装（可选）

若自动安装失败，手动在 `~/.config/opencode/opencode.json`（全局）或项目根 `opencode.json`（项目级）配置：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": [
    "yunqudev-plugin@git+http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin.git"
  ]
}
```

## 首次登录

插件零配置——broker 地址与应用 ID 都已内置于脚本。重启 opencode 后，在会话里分别说「登录 Teambition」和「登录 GitLab」（或直接开始任务，缺凭证时会自动引导），插件会打开浏览器完成 OAuth 授权，自动写入 `~/.yq-workflow/user-token.json`。登录一次永久有效（token 自动刷新）。

## 使用

重启 opencode 后，在会话里说「开始任务 <tb-id>」（tb-id 形如 `LTNQ-19995`），AI 自动加载 skill 并按流程推进。
