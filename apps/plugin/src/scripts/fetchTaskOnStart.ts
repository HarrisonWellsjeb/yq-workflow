#!/usr/bin/env node
/**
 * UserPromptExpansion hook 入口：用户执行 /start <tb-id> 时，初始化开发流程状态机。
 *
 * 新架构下，本 hook 极轻——只做一件事：用 command_args 的 tb-id 初始化
 * workflow/<tbId>/progress.json（8 步全 pending 状态机）。所有实质动作（拉任务、
 * 切分支、提交、提 MR）都由 task-dispatch hook 在 Claude 建 task 时执行。
 *
 * 任何失败都不阻断 /start（exit 0 + stderr 警告）。已存在的 progress.json 保留
 * （重新 /start 只在缺失时初始化，不覆盖进行中的流程）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { initProgress } from '../utils/progress'

const __dirname = dirname(fileURLToPath(import.meta.url))
const WORKFLOW_DIR = join(__dirname, '..', 'workflow')

/** UserPromptExpansion hook 的 stdin 载荷形态。 */
interface HookInput {
  command_args?: string
}

/** UserPromptExpansion hook 的 stdout 输出形态。 */
interface HookOutput {
  hookSpecificOutput: {
    hookEventName: 'UserPromptExpansion'
    additionalContext: string
  }
}

// 1. 读取 hook 输入（UserPromptExpansion 的 stdin JSON）
let input: HookInput = {}
try {
  input = JSON.parse(readFileSync(0, 'utf8')) as HookInput
} catch {
  // stdin 解析失败静默退出，绝不阻断
  process.exit(0)
}

// 2. 从 command_args 提取首个 shortId
const ids = String(input.command_args ?? '')
  .split(/[\s,]+/)
  .filter(Boolean)
if (ids.length === 0) {
  process.exit(0)
}
const tbId = ids[0]!

// 3. 初始化 progress.json（已存在则保留，不覆盖进行中的流程）
try {
  const progressPath = join(WORKFLOW_DIR, tbId, 'progress.json')
  if (!existsSync(progressPath)) {
    initProgress(WORKFLOW_DIR, tbId)
    process.stderr.write(
      `[fetchTaskOnStart] 已初始化 ${tbId} 的开发流程状态机（workflow/${tbId}/progress.json）\n`,
    )
  }
} catch (err) {
  process.stderr.write(
    `[fetchTaskOnStart] 初始化 ${tbId} 的 progress.json 失败（非阻断）：${(err as Error).message}\n`,
  )
}

// 4. 回一行 additionalContext，告知 Claude 流程已就绪、由 progress.json 驱动
const output: HookOutput = {
  hookSpecificOutput: {
    hookEventName: 'UserPromptExpansion',
    additionalContext: `开发流程状态机已就绪：读取 \${CLAUDE_PLUGIN_ROOT}/workflow/${tbId}/progress.json。先一次性 TaskCreate 全部 8 步（subject="yunqudev:<步骤名>"、description="${tbId}"，步骤名见 progress.json 的 steps），再按序推进——auto 步骤（获取任务详情/切换分支/提交代码/创建MR留痕）由 hook 自动跑（建 task 时跑前导、上一步完成时链式跑后续），智能步骤（分析代码/编码/准备提交/选择评审人）由你亲自完成；每步 done 后 TaskUpdate 标 completed。`,
  },
}
process.stdout.write(JSON.stringify(output))
