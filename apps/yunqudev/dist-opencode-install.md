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

2. **配置凭证**：按以下顺序逐项确认（新 OAuth 登录流程，**不再收集 `APP_SECRET`/`ORG_ID`/`OPERATOR_ID`**）：

   a. **OAuth Server 地址**：检查环境变量 `TB_BROKER_URL` 是否已设置（OAuth Server 地址，如 `http://10.0.0.5:3001`）。未设置则询问用户提供，并让其写入 shell 配置（如 `~/.zshrc`）：

   ```sh
   export TB_BROKER_URL=http://10.0.0.5:3001
   ```

   设置后需重开终端（或 `source` 配置）使其生效。

   b. **Teambition 应用 ID**：检查 `~/.yq-workflow/secrets.json` 是否含 `teambition.APP_ID`（SSO URL 用，非机密）。缺失则向用户索取并写入该文件（创建若不存在，权限设 600）：

   ```json
   {
     "teambition": { "APP_ID": "" },
     "gitlab": { "API_BASE": "http://10.0.0.110/api/v4", "TOKEN": "" }
   }
   ```

   c. **GitLab Token**：确认 secrets.json 的 `gitlab.TOKEN`（Personal Access Token）已填；`API_BASE` 默认 `http://10.0.0.110/api/v4`，如不同请确认。

   d. **登录 Teambition**：检查 `~/.yq-workflow/user-token.json` 是否存在。不存在则告知用户——**在第 3 步重启 opencode 之后**，在会话里说「登录 Teambition」（或调用 `yunqudev_login` 工具），会自动打开浏览器完成 SSO 登录，成功后生成 `user-token.json`。

3. **告知用户重启**：配置写完后，告诉用户**重启 opencode** 才会加载插件（git URL 模式需启动时 clone）。

4. **验证**：重启后用户在会话里说「开始任务 <tb-id>」，插件应自动加载并推进流程。若加载失败，检查：
   - 本机能否访问 `yunqutech.gitlab.com`（git clone 权限：SSH key 或 GitLab 账号）
   - `opencode.json` 的 JSON 合法性（数组逗号、引号）
   - opencode 日志：`opencode run --print-logs "hello" 2>&1 | grep -i yunqudev-plugin`

## 注意

- 凭证文件 `~/.yq-workflow/secrets.json` 是机密，不要回显完整内容、不要提交 git。
- 不要修改用户 opencode.json 中的其它配置项。
