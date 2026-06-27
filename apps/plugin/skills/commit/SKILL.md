---
name: commit
argument-hint: <tb-id>
description: 提交、commit。根据代码diff，生成提交信息。
allowed-tools: Bash(git diff:*) Bash(git log:*) Bash(git add:*) Agent TaskCreate TaskUpdate TaskList TaskGet
---

全程以 `$0`（tb-id）为锚——CLI 只从 `workflow/$0/` 落盘文件读 ticket/type/TB-LINK，不解析当前分支（并发/worktree 下当前分支不可靠）。

## workflow

- [] 运行 `git diff` 查看本次改动，理解 diff
- [] 根据 diff 生成 commit-msg 的模型部分：
  - `subject`：一句话简述本次改动
  - `body`：详细描述改动内容与原因（多行，可分点）
- [] `git add` 暂存**本次任务相关**的文件（不全量 add）
- [] **code review（sub agent 执行）**：在提交前对**已暂存的改动**做 review，过程隔离在 sub agent 中，主 agent 只接收结论
  - 用 **Agent 工具**派遣一个 sub agent，prompt 指示：
    - 用 **Skill 工具**调用 `code-review-expert`，审查范围 = 已暂存改动（`git diff --cached`，即其默认 `git diff` 等价的 working tree 范围）
    - **非交互**：告知 `code-review-expert` 本次为非交互调用，只产出 review 结论（Overall assessment + P0–P3 findings），**跳过**其 "Next Steps" 询问，不要 implement 任何 fix
    - **只返回结论**作为 sub agent 返回值；**禁止**返回完整 diff、修改 working tree
  - 主 agent 收到结论：若存在阻断级问题（P0/P1），**暂停并等用户确认**是否继续提交；无 P0/P1 则进入下一步
- [] 调用 CLI 提交：`node ${CLAUDE_PLUGIN_ROOT}/scripts/createCommit.mjs --subject "<简述>" --tb-id $0 [--body "<详细描述>"] [--footer "<额外页脚>"]...`
  - CLI 自动完成：以 `--tb-id` 读 `workflow/$0/branch.json` 取 type、ticket 用 tb-id、映射 emoji 与 commit type、合并 `--footer` 与 task.json 的 `link`（`TB-LINK`）、提交已暂存内容（CLI 不 add）

## commit-msg 格式（由 CLI 组装）

```
<emoji> <type>: <ticket> <subject>

<body>

<其他 footer（可选，--footer 可多次）>
TB-LINK: <link>
```

本 skill 只产出 `subject`/`body`，可选用 `--footer` 追加页脚；`emoji`/`type`/`ticket`/`TB-LINK` 均由 CLI 填。

`body` 示例（分点描述改动，便于回溯）：

```
新增组件：
- SecretKeyModal：产品密钥激活弹窗
- MultiLineEllipsisText：多行文本省略组件

功能优化：
- 添加系统管理员权限判断
- 激活成功后自动刷新许可证信息
```
