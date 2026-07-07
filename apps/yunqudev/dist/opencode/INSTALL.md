# 安装 dev-plugin

按以下步骤为用户安装 dev-plugin（yunqu 研发 agent 插件）。

## 步骤

1. **写入 plugin 配置**：在用户的 opencode 配置文件中加入 plugin 条目。优先项目级 `opencode.json`（当前工作目录），若不存在则用全局 `~/.config/opencode/opencode.json`。把下面这一行加入（或合并到已有的）`plugin` 数组：

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugin": [
       "dev-plugin@git+http://yunqutech.gitlab.com/common/tools/yunqu-workflow/dev-plugin.git"
     ]
   }
   ```

   若文件已有 `plugin` 数组，只追加这一个字符串元素，不要覆盖其它插件。

2. **配置凭证**：检查 `~/.yq-workflow/secrets.json` 是否存在且字段齐全。缺失则逐项询问用户提供以下凭证，并写入该文件（创建若不存在，权限设 600）：

   ```json
   {
     "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },
     "gitlab": { "API_BASE": "http://10.0.0.110/api/v4", "TOKEN": "" }
   }
   ```

   - Teambition：`APP_ID`/`APP_SECRET`（开放平台应用）、`ORG_ID`（组织）、`OPERATOR_ID`（当前操作者账号 ID）
   - GitLab：`TOKEN`（Personal Access Token）；`API_BASE` 默认 `http://10.0.0.110/api/v4`，如不同请确认

3. **告知用户重启**：配置写完后，告诉用户**重启 opencode** 才会加载插件（git URL 模式需启动时 clone）。

4. **验证**：重启后用户在会话里说「开始任务 <tb-id>」，插件应自动加载并推进流程。若加载失败，检查：
   - 本机能否访问 `yunqutech.gitlab.com`（git clone 权限：SSH key 或 GitLab 账号）
   - `opencode.json` 的 JSON 合法性（数组逗号、引号）
   - opencode 日志：`opencode run --print-logs "hello" 2>&1 | grep -i dev-plugin`

## 注意

- 凭证文件 `~/.yq-workflow/secrets.json` 是机密，不要回显完整内容、不要提交 git。
- 不要修改用户 opencode.json 中的其它配置项。
