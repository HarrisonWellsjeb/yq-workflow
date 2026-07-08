# 安装 yunqudev-plugin

按以下步骤为用户安装 yunqudev-plugin（yunqu 研发 agent 插件）。

## 步骤

1. **写入 plugin 配置**：在用户的 opencode 配置文件中加入 plugin 条目。优先项目级 `opencode.json`（当前工作目录），若不存在则用全局 `~/.config/opencode/opencode.json`。把下面这一行加入（或合并到已有的）`plugin` 数组：

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugin": [
       "yunqudev-plugin@git+http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin.git"
     ]
   }
   ```

   若文件已有 `plugin` 数组，只追加这一个字符串元素，不要覆盖其它插件。

2. **首次登录（零配置）**：插件已内置 broker 地址与应用 ID，用户无需手写任何凭证文件。**在第 3 步重启 opencode 之后**，引导用户完成两次 OAuth 登录（都会自动打开浏览器，授权后自动写入 `~/.yq-workflow/user-token.json`）：

   a. **登录 Teambition**：在会话里说「登录 Teambition」（或调 `yunqudev_login` 工具）。浏览器打开 Teambition SSO 页面，用户登录 + 同意后自动写入本地。

   b. **登录 GitLab**：在会话里说「登录 GitLab」（或调 `yunqudev_login_gitlab` 工具）。浏览器打开 GitLab 授权页面，用户授权后自动写入本地。

   两个登录都是一次性操作，token 自动刷新，无需重复登录。

3. **告知用户重启**：配置写完后，告诉用户**重启 opencode** 才会加载插件（git URL 模式需启动时 clone）。

4. **验证**：重启后用户在会话里说「开始任务 <tb-id>」，插件应自动加载并推进流程。若加载失败，检查：
   - 本机能否访问 `yunqutech.gitlab.com`（git clone 权限：SSH key 或 GitLab 账号）
   - `opencode.json` 的 JSON 合法性（数组逗号、引号）
   - opencode 日志：`opencode run --print-logs "hello" 2>&1 | grep -i yunqudev-plugin`

## 注意

- 登录生成的 `~/.yq-workflow/user-token.json` 含 access token，不要回显完整内容、不要提交 git。
- 不要修改用户 opencode.json 中的其它配置项。
