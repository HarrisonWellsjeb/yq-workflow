---
name: yunqudev-update
description: 更新 yunqudev-plugin 插件到最新版。用户说「更新插件」「升级插件」「插件更新」「yunqudev 更新」时加载。清缓存后重装，拉取最新 main 分支。
---

## 何时使用

用户说「更新插件」「升级插件」「插件版本旧了」「yunqudev 不工作/报错（可能是版本过旧）」时加载本 skill。

## 更新步骤

`opencode plugin -f` **不会**重新下载已缓存的包（`-f` 只替换 config 记录，不强制重 clone）。必须先清缓存再重装：

1. **清缓存**（删除旧版本下载缓存）：

```sh
rm -rf ~/.cache/opencode/packages/yunqudev-plugin*
```

2. **重装插件**（拉取最新 main）：

```sh
opencode plugin yunqudev-plugin@git+http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin.git -g
```

`-g` 装到全局配置（`~/.config/opencode/opencode.json`）。如果用户原本装在项目级，去掉 `-g`。

3. **告知用户重启**：必须**重启 opencode** 才会加载新版本（插件在启动时加载）。

## 验证更新

重启后，让用户重新尝试之前失败的操作。如果更新是为了修 bug，确认问题已解决。

## 注意

- 更新不影响登录态（`~/.yq-workflow/user-token.json` 保持不变，无需重新登录）。
- 如果用户想锁定特定版本，在 `opencode.json` 的 plugin URL 末尾加 `#v3.3.1`（版本号对应 git tag），改 tag 号后清缓存重启即可切换版本。
