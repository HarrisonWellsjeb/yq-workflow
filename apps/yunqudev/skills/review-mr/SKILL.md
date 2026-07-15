---
name: review-mr
description: 处理 MR 评审评论。用户说「处理评审」「处理 review」「MR 评论」「code review 评论」「评审意见」时加载。拉取 MR threads → 分析合理性 → 用户确认 → 修复/反驳 → 回复+resolve。
---

## 何时使用

用户说「处理评审」「处理 review」「MR 评论」「code review 评论」「评审意见」时加载本 skill。需已通过 `yunqudev_post` 创建 MR（有 `mr.json`）。

## 前提

- 已完成 `yunqudev_post`，`mr.json` 存在（含 iid）
- 已登录 GitLab（`yunqudev_login_gitlab`）
- MR 上已有评审评论（GitLab code review）

## 完整流程

### 1. 拉取评审 threads

调 `yunqudev_review_threads(tbId)` 获取所有 unresolved threads。

- 若返回 `total: 0` → 告知用户"暂无未处理的评审评论"
- 若返回 `code: 1` 且 message 含"未找到 MR" → 提示先调 `yunqudev_post`

### 2. 逐条分析

对每个 thread，**结合代码上下文**分析：

1. 读取 thread 指向的文件和行号（`file` + `line` 字段）
2. 读取周围代码理解上下文
3. 判断评审意见是否合理

输出分析报告（表格）：

| #   | 评论者 | 意见摘要     | 判定     | 方案/反驳理由            |
| --- | ------ | ------------ | -------- | ------------------------ |
| 1   | 张三   | useMemo 优化 | ✅合理   | 包裹 useMemo，避免重渲染 |
| 2   | 李四   | 改用 class   | ❌不合理 | 项目约定全函数组件       |

### 3. 询问用户

> "以上是所有评审评论的分析。你想处理哪些？（输入编号，或「全部」）"

### 4. 执行修复（合理的）

对用户选择中标记为 ✅合理 的：

1. **修改代码** — 按 analysis 中的方案逐条修改
2. **提交** — 调 `yunqudev_commit(tbId, { subject, body })` 提交
3. **获取 commit-id** — 运行 `git rev-parse --short HEAD` 获取短 commit hash
4. **回复+resolve+push** — 对每条调：
   ```
   yunqudev_reply_thread(tbId, discussionId, `已在 ${commitId} 中修复`, { resolve: true, push: true })
   ```

### 5. 执行反驳（不合理的）

对用户选择中标记为 ❌不合理 的：

1. **生成反驳文案** — 有理有据，引用代码上下文说明为什么不采纳
2. **展示给用户确认** — "以下反驳文案是否合适？"
3. **回复+resolve** — 确认后调：
   ```
   yunqudev_reply_thread(tbId, discussionId, "反驳文案...", { resolve: true })
   ```

### 6. 总结

所有处理完成后，输出总结：

> ✅ 已处理 N 条评审评论：
>
> - 修复 X 条（commit abc1234）
> - 回复 Y 条
> - 全部已 resolve
