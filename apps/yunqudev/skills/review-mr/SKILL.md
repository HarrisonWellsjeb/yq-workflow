---
name: review-mr
description: 处理 MR 评审评论。用户说「处理评审」「处理 review」「MR 评论」「code review 评论」「评审意见」「解决 MR 评论」「解决 MR 议题」时加载。拉取 MR threads → 分析合理性 → 用户确认 → 修复/反驳 → 统一 commit+push → 逐条回复+resolve。
---

## 何时使用

用户说「处理评审」「处理 review」「MR 评论」「code review 评论」「评审意见」「解决 MR 评论」「解决 MR 议题」时加载本 skill。需已通过 `yunqudev_post` 创建 MR（有 `mr.json`）。

## 前提

- 已完成 `yunqudev_post`，`mr.json` 存在（含 iid）
- 已登录 GitLab（`yunqudev_login_gitlab`）
- MR 上已有评审评论（GitLab code review）

## 完整流程

### 1. 拉取评审 threads

调 `yunqudev_review_threads(tbId)` 获取所有 unresolved threads。

- 若返回 `total: 0` → 告知用户"暂无未处理的评审评论"，结束
- 若返回 `code: 1` 且 message 含"未找到 MR" → 提示先走正常开发流程创建 MR

### 2. 逐条分析

对每个 thread，**结合代码上下文**分析：

1. 读取 thread 指向的文件和行号（`file` + `line` 字段）
2. 读取周围代码理解上下文
3. 判断评审意见是否合理

每条给出判定：
- **✅ 接受** → 给出修复方案（改什么、怎么改）
- **❌ 拒绝** → 给出拒绝原因（有理有据，引用代码上下文）

输出分析报告（表格）：

| #   | 评论者 | 意见摘要     | 判定     | 方案/拒绝原因            |
| --- | ------ | ------------ | -------- | ------------------------ |
| 1   | 张三   | useMemo 优化 | ✅ 接受  | 包裹 useMemo，避免重渲染 |
| 2   | 李四   | 改用 class   | ❌ 拒绝  | 项目约定全函数组件       |

### 3. 询问用户

> "以上是所有评审评论的分析。你想处理哪些？（输入编号，或「全部」/「全部接受」）"

用户可以选择处理部分或全部。

### 4. 统一编码

对用户选择处理的意见中标记为 ✅接受 的：

1. **统一修改代码** — 按分析中的方案一次性修改所有文件
2. **统一 commit + push** — 一次提交所有修改：
   - `git add` 暂存
   - 调 `yunqudev_commit(tbId, { subject, body })` 提交
   - `git push`
3. **获取 commit-id** — 运行 `git rev-parse --short HEAD` 获取短 commit hash

**注意：** 代码修改和 push 在回复评审之前一次性完成，回复时不再需要 `--push`。

### 5. 逐条回复（接受的）

对用户选择处理中标记为 ✅接受 的每条意见：

1. **按模板生成回复内容**：

```
已在 {commit-id} 中修复

修复方案：{具体方案描述}
```

2. **展示给用户确认** — "以下回复内容是否合适？"
3. **用户确认后发送** — 调：
   ```
   yunqudev_reply_thread(tbId, discussionId, body, { resolve: true })
   ```
   （不需要 `--push`，代码已统一 push 过了）

### 6. 逐条回复（拒绝的）

对用户选择处理中标记为 ❌拒绝 的每条意见：

1. **生成回复内容** — 直接给出拒绝原因
2. **展示给用户确认** — "以下回复内容是否合适？"
3. **用户确认后发送** — 调：
   ```
   yunqudev_reply_thread(tbId, discussionId, body, { resolve: true })
   ```

### 7. 总结

所有处理完成后，输出总结：

> ✅ 已处理 N 条评审评论：
>
> - 接受 X 条，已修复（commit abc1234）
> - 拒绝 Y 条，已回复原因
> - 全部已 resolve
