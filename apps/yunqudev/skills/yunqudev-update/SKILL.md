---
name: yunqudev-update
description: 更新 yunqudev-plugin 插件到最新版。用户说「更新插件」「升级插件」「插件更新」「yunqudev 更新」时加载。执行 opencode plugin -f 强制重新拉取最新 main 分支。
---

## 何时使用

用户说「更新插件」「升级插件」「插件版本旧了」「yunqudev 不工作/报错（可能是版本过旧）」时加载本 skill。

## 更新步骤

1. **执行更新命令**：

```sh
opencode plugin yunqudev-plugin@git+http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin.git -f
```

`-f`（`--force`）会替换现有版本，重新 clone 最新 main 分支。如果用户装在全局配置（大多数情况），加 `-g`：

```sh
opencode plugin yunqudev-plugin@git+http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin.git -f -g
```

2. **告知用户重启**：更新完成后，用户必须**重启 opencode** 才会加载新版本（插件在启动时加载）。

## 验证更新

重启后，用户可以在会话里确认插件版本。如果更新是为了修复某个问题，让用户重新尝试之前失败的操作。

## 备选方案（命令失败时）

如果 `opencode plugin -f` 命令不可用或失败，手动清缓存重装：

```sh
rm -rf ~/.cache/opencode/packages/yunqudev-plugin*
```

然后重启 opencode，会自动重新 clone 最新 main。

## 注意

- 更新不会影响用户的登录态（`~/.yq-workflow/user-token.json` 保持不变，无需重新登录）。
- 如果用户想锁定特定版本，在 `opencode.json` 的 plugin URL 末尾加 `#v3.2.0`（版本号对应 git tag）。
