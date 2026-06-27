---
name: mr
argument-hint: <tb-id>
description: mr、gitlab mr、创建 mr、创建 gitlab mr
allowed-tools: Bash(git log *) Bash(git diff *) TaskCreate TaskUpdate TaskList TaskGet
---

本技能通过本地 CLI 创建 gitlab mr，全程以 `$0`（tb-id）为锚——CLI 只从 `workflow/$0/` 落盘文件读数据，不依赖当前分支（并发/worktree 下当前分支不可靠）。mr 流程的确定逻辑（取分支元信息 / push / 从最新 commit 提取 title·description / 创建 MR / 落盘 mr.json）已全部下沉到 `createMr.mjs`，skill 只负责让用户选定 assignee，其余一条命令完成。

## workflow

- [] 选择 assignee：运行 `node ${CLAUDE_PLUGIN_ROOT}/scripts/gitlabMergeMembers.mjs` 获取有合并权限的成员（结果持久化于 `cache/gitlab/merge-members.json`，按 project_id 分键、7 天内复用，`--refresh` 强制回源刷新），用 AskUserQuestion 询问用户选择一位，取其 `id` 作为 `assignee-id`
- [] 创建 MR：运行 `node ${CLAUDE_PLUGIN_ROOT}/scripts/createMr.mjs --assignee-id <assignee-id> --tb-id $0`
  - CLI 自动完成：以 `--tb-id` 读 `workflow/$0/branch.json` 取 source/target 分支、`git push origin <source-branch>`、从最新一条 commit 提取 title(subject)/description(body)、解析 project_id、创建 MR、落盘 `workflow/$0/mr.json`
  - 可选：`--title <t>` / `--description <d>` 覆盖默认（默认取最新 commit）、`--no-push` 跳过推送、`--dry-run` 只预览不执行
- [] teambition 留痕：运行 `node ${CLAUDE_PLUGIN_ROOT}/scripts/afterMrTrace.mjs --tb-id $0`（评论 MR / 更新缺陷原因 / 改状态为阻塞；按动作幂等，失败重跑本步即可补做，明细见 `workflow/$0/trace.log`）
