---
name: start
argument-hint: <tb-id>
description: 根据 teambition 任务，按 progress 状态机推进开发流程
allowed-tools: Bash(git diff:*) Bash(git add:*) Agent TaskCreate TaskUpdate TaskList TaskGet
---

## workflow

本 skill 由 `${CLAUDE_PLUGIN_ROOT}/workflow/$0/progress.json` 驱动。**先一次性建出全部 8 个 task，再按序推进**——auto 步骤由 hook 自动跑（建 task 时跑前导、上一步完成时链式跑后续），智能步骤由你亲自完成。

> **task 命名约定**：`TaskCreate(subject="yunqudev:<步骤名>", description="$0")`——前缀 `yunqudev:` 隔离（非本流程的 task 不触发 hook），description 恒为 tb-id（hook 据此定位 progress.json）。

### 第 0 步：一次性建出全部 task

`/start` 已初始化 `progress.json`（8 步全 pending）。你立即按顺序 `TaskCreate` 全部 8 步（subject 分别为下表的 8 个步骤名，description 均为 `$0`）。建前两个 task 时 hook 会顺势把前导 auto 步（获取任务详情、切换分支）跑完。

### 循环推进

读 `progress.json` → 取首个 `status ≠ done` 的步骤：

- **已是 done**（auto 步已被 hook 跑完）→ 确认结果无误后 `TaskUpdate` 标 completed，回到循环。
- **智能步骤**→ 亲自完成（见下）→ `TaskUpdate` 标 completed（hook 据此链式跑下一个 auto 步），回到循环。
- 全部 done → 向用户汇报完成。

### 智能步骤（由你完成）

- **分析代码**：读 `workflow/$0/task.md` 理解需求，探索代码、列计划。若任务为缺陷（`task.json` 的 `sfcName` 为「缺陷」），把「缺陷原因 + 修复方案」写入 `workflow/$0/defect.md`（两段：`**缺陷原因**` / `**修复方案**`，面向产品测试，无代码细节、无标题）。
- **编码**：编码实现；AskUserQuestion 确认完成。
- **准备提交**：`git diff` 理解改动 → 生成 commit message（**subject 只写改动描述，如「产品授权页面优化」——不要带 emoji/type/ticket 前缀，`🐛 fix: LTNQ-xxx` 由 CLI 自动补**；body 分点描述）→ `git add` 暂存本次相关文件 → code review（Agent 派 sub agent 调 `code-review-expert`，非交互只出结论，P0/P1 暂停等确认）→ 把 `{subject, body, footer}` 写入 `workflow/$0/commit-msg.json`。完成后标 completed → hook 链式跑「提交代码」。
- **选择评审人**：跑 `node ${CLAUDE_PLUGIN_ROOT}/scripts/gitlabMergeMembers.mjs` 取成员，AskUserQuestion 选一位，把 `{assigneeId}` 写入 `workflow/$0/assignee.json`。完成后标 completed → hook 链式跑「创建MR留痕」。

### auto 步骤（hook 自动跑，你只确认 + 标 completed）

- **获取任务详情 / 切换分支**：建 task 时即跑（拉任务落 `task.md` / 切分支落 `branch.json`）。
- **提交代码 / 创建MR留痕**：分别在前置智能步（准备提交 / 选择评审人）完成时由 hook 链式跑（提交 / 建 MR + teambition 留痕）。
- **hook 失败**（收到 stderr、对应 task 未推进）：按 stderr 处理后，把该步 task 重新 `TaskUpdate` 标 in_progress 再 completed（或重建该 task）触发重试。常见：**获取任务详情**缺凭证 → 对话索取写入 `${CLAUDE_PLUGIN_ROOT}/openapi/secrets.local.json`；**切换分支**缺 sprintId 映射 → AskUserQuestion 问 `originBranch` 写入 `workflow/$0/origin-branch.json`；**提交代码/创建MR留痕**通常是缺前置交接文件。

### 关卡（commit 与 MR 不自动合并）

- **编码完成后**（进入"准备提交"前）：AskUserQuestion 问是否提交。否 → 继续编码（支持原子提交多次）。
- **提交代码完成后**（进入"选择评审人"前）：AskUserQuestion 问是否提 MR。否 → 回"编码"继续。

### 终止

所有步骤 done → 流程完成，向用户汇报分支 / commit / MR 情况。
