---
name: branch
argument-hint: <tb-id>
description: 根据 teambition 任务类型 创建并切换分支
allowed-tools: TaskCreate TaskUpdate TaskList TaskGet
---

调用 `node ${CLAUDE_PLUGIN_ROOT}/scripts/createBranch.mjs --short-id $0` 创建并切换到符合规范的分支。

脚本读取 `${CLAUDE_PLUGIN_ROOT}/workflow/$0/task.json` 的任务类型与迭代，结合 `${CLAUDE_PLUGIN_ROOT}/assets/sprintId2branch.md` 的 sprintId→版本映射，推导分支名并执行 `git fetch` + `git checkout`（分支已存在则直接切换，否则从 `origin/{originBranch}` 新建）。

## sprintId 无映射（退出码 2）

脚本退出码 2 表示该任务的 sprintId 在 `${CLAUDE_PLUGIN_ROOT}/assets/sprintId2branch.md` 中尚无映射。用 AskUserQuestion 询问用户对应的 originBranch（格式 `release-{version}`，如 `release-5.9.1`），再带 `--origin-branch <值>` 重新调用脚本——脚本会自动把新映射追加到 `${CLAUDE_PLUGIN_ROOT}/assets/sprintId2branch.md`。
