---
name: yunqudev
description: 根据 Teambition 任务推进完整开发流程——拉任务/切分支/分析编码/提交/提MR/回写 Teambition。用户说"开始任务 <tb-id>"/"开发 <tb-id>"时加载。
---

## 何时使用

用户说「开始任务 <tb-id>」「开发 <tb-id>」「做 <tb-id>」时加载本 skill。tb-id 是 Teambition 任务短编号（形如 `LTNQ-19995`）。

## 状态机（单一真相源）

流程由 `<项目根>/.yunqudev/workflow/<tbId>/progress.json` 驱动，共 8 步。每次操作前调 `yunqudev_next` 取下一个未完成步骤。

**循环：** `yunqudev_next` → 取到步骤 → auto 步调对应工具 / 智能步亲自做后调 `yunqudev_mark` → 回循环，直到 next 返回 null。

## 操作原语（工具名是跨宿主约定）

| 工具                     | 用途                                   | 类型 |
| ------------------------ | -------------------------------------- | ---- |
| `yunqudev_init`          | 初始化状态机                           | 启动 |
| `yunqudev_next`          | 查询下一步                             | 查询 |
| `yunqudev_fetch`         | 拉任务详情 → task.md                   | auto |
| `yunqudev_branch`        | 切换开发分支                           | auto |
| `yunqudev_commit`        | 组装规范 commit 并提交（需先 git add） | auto |
| `yunqudev_post`          | push + 建 MR + 回写 Teambition         | auto |
| `yunqudev_mark`          | 标记智能步完成                         | 状态 |
| `yunqudev_merge_members` | 取 GitLab 可评审成员                   | 查询 |
| `yunqudev_login`         | 登录 Teambition（SSO，首次使用）       | 登录 |

auto 步骤的工具**成功后自动标记 done**，无需手动 mark。

## 启动

1. 调 `yunqudev_init(tbId)` 初始化状态机。
2. 调 `yunqudev_fetch(tbId)` 拉任务（auto，成功自动标记「获取任务详情」）。
3. 读 `<项目根>/.yunqudev/workflow/<tbId>/task.md` 理解需求。

## 8 步详解

### 1 获取任务详情（auto）

调 `yunqudev_fetch`。成功后 task.md 已生成。**失败 code=10** = 缺凭证 → 对话向用户索取，写入 `~/.yq-workflow/secrets.json`（结构见末尾），重试。

### 2 切换分支（auto）

调 `yunqudev_branch`。**失败 code=2** = 缺 sprintId 映射 → 询问用户 `originBranch`（形如 `release-5.9.1`），带 `originBranch` 参数重试 `yunqudev_branch`。

### 3 分析代码（智能）

读 task.md 理解需求，探索代码、列实现计划。若任务为缺陷（task.json 的 `sfcName` 为「缺陷」），把「缺陷原因 + 修复方案」写入 `.yunqudev/workflow/<tbId>/defect.md`（两段：`**缺陷原因**` / `**修复方案**`，面向产品测试，无代码细节、无标题）。完成后 `yunqudev_mark(tbId, "分析代码", "done")`。

### 4 编码（智能）

编码实现。完成后 `yunqudev_mark(tbId, "编码", "done")`。

### 5 准备提交（智能）

`git diff` 理解改动 → 生成 commit message（**subject 只写改动描述，如「产品授权页面优化」——不带 emoji/type/ticket 前缀，`✨ feature: LTNQ-xxx` 由工具自动补**；body 分点描述）→ `git add` 暂存本次相关文件 → code review（派子代理做 code review，非交互只出结论，P0/P1 暂停等确认）→ `yunqudev_mark(tbId, "准备提交", "done")`。

### 6 提交代码（auto）

调 `yunqudev_commit(tbId, {subject, body?, footer?})`。工具自动组装规范 commit-msg 并提交。

### 7 选择评审人（智能）

调 `yunqudev_merge_members(tbId)` 取成员列表 → 询问用户选一位 → `yunqudev_mark(tbId, "选择评审人", "done")`。

### 8 创建MR留痕（auto）

调 `yunqudev_post(tbId, {assigneeId})`。push + 建 MR + 回写 Teambition（评论 MR / 更新缺陷原因 / 改状态为阻塞）。

## 关卡（不自动合并）

- **编码完成后**（进入「准备提交」前）：询问用户是否提交。否 → 继续「编码」（支持原子提交多次）。
- **提交代码完成后**（进入「选择评审人」前）：询问用户是否提 MR。否 → 回「编码」继续。

## code review

「准备提交」阶段派子代理做 code review（非交互，P0/P1 暂停等确认）。具体派发机制由宿主决定（opencode 下用 task subagent）。

## 错误处理

- **fetch code=10**：缺凭证 → 对话索取写入 `~/.yq-workflow/secrets.json`，重试。
- **branch code=2**：缺 sprintId 映射 → 问 originBranch 重试。
- **commit/post 失败**：通常是缺前置数据（如未 git add、未选 assigneeId），查 progress.json 定位。
- **留痕部分失败**：`yunqudev_post` 内部幂等可重跑补做。

## 登录（首次使用）

首次使用需分别登录 Teambition 和 GitLab：

### Teambition 登录

调 `yunqudev_login` 工具：

- 自动打开浏览器到 Teambition SSO 页面
- 用户登录 + 同意后自动写入本地
- 登录一次永久有效

### GitLab 登录

调 `yunqudev_login_gitlab` 工具：

- 自动打开浏览器到 GitLab 授权页面
- 用户授权后自动写入本地

前提：环境变量 `TB_BROKER_URL` 已设（OAuth Server 地址）。

## 终止

所有步骤 done → 流程完成，向用户汇报分支 / commit / MR 情况。

## 凭证文件结构（~/.yq-workflow/secrets.json）

```json
{
  "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },
  "gitlab": { "API_BASE": "http://10.0.0.110/api/v4", "TOKEN": "" }
}
```
