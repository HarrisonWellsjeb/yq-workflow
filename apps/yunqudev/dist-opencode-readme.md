# yunqudev-plugin

yunqu 研发 agent 插件（opencode）：集成 Teambition 任务管理与 GitLab MR 流程。给定一个 Teambition 任务，插件按 8 步状态机推进开发流程（拉任务 → 切分支 → 编码 → 提交 → 提 MR → 回写 Teambition）。

## 安装

在 opencode 会话里粘贴下面这句话，opencode 会自动完成安装与凭证配置：

```
Fetch and follow instructions from http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin/-/raw/main/INSTALL.md
```

opencode 会读取 INSTALL.md，自动写入 `opencode.json` 的 plugin 配置、引导填写凭证。完成后重启 opencode 即可。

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

凭证写入 `~/.yq-workflow/secrets.json`（不入 git，每人本机自填）：

```json
{
  "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },
  "gitlab": { "API_BASE": "http://10.0.0.110/api/v4", "TOKEN": "" }
}
```

## 使用

重启 opencode 后，在会话里说「开始任务 <tb-id>」（tb-id 形如 `LTNQ-19995`），AI 自动加载 skill 并按流程推进。
