#!/usr/bin/env node
// 提交前 lint 检查:项目根有 Makefile + lint target 时跑 make lint,失败阻断。
// 无 Makefile 或无 lint target 时静默跳过(退出 0)。stdout 打印 JSON 结果供工具消费。
import { runLint } from '../utils/runLint'
import { resolveProjectRoot } from '../utils/projectRoot'

const projectRoot = resolveProjectRoot()
const result = runLint(projectRoot)

// 过程信息 + 结果走 stderr,纯 JSON 结果走 stdout(与 gitlabMergeMembers 模式一致)
if (!result.ran) {
  console.error(`[runLint] 跳过:${result.reason}`)
} else if (result.passed) {
  console.error('[runLint] make lint 通过')
} else {
  console.error(`[runLint] make lint 失败(exit ${result.code})`)
}

console.log(JSON.stringify(result))

// 失败(lint 未通过)退出非 0,阻断后续 commit
if (result.ran && !result.passed) {
  process.exit(1)
}
