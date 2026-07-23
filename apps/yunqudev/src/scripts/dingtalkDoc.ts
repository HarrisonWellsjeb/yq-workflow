#!/usr/bin/env node
/**
 * dingtalkDoc — 导出钉钉文档为 Markdown。
 *
 * 用法：
 *   node dingtalkDoc.js <url或nodeId>                    输出到 stdout
 *   node dingtalkDoc.js <url或nodeId> --task <tbId>      保存到 .yunqudev/workflow/<tbId>/dingtalk-docs.md
 *                                                         并在 task.md 末尾追加引用
 *
 * 从 URL（alidocs.dingtalk.com/i/nodes/{nodeId}）或直接 nodeId/dentryUuid 解析出文档 ID，
 * 调 packages/dingtalk 的 exportDocToMarkdown 导出。
 */

import { exportDocToMarkdown } from '@yq-workflow/dingtalk'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { resolveWorkflowRoot } from '../utils/projectRoot'

/** 从 URL 或裸 ID 解析出 dentryUuid。 */
function parseNodeId(input: string): string {
  const match = input.match(/nodes\/([A-Za-z0-9]+)/)
  if (match) return match[1]
  return input.trim()
}

/** 解析 --task 参数。 */
function parseTaskArg(argv: string[]): string | undefined {
  const idx = argv.indexOf('--task')
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1]
  const eq = argv.find((a) => a.startsWith('--task='))
  if (eq) return eq.slice(7)
  return undefined
}

/** 在 task.md 末尾追加钉钉文档引用（已有则跳过）。 */
function appendToTaskMd(taskDir: string): void {
  const taskMdPath = join(taskDir, 'task.md')
  if (!existsSync(taskMdPath)) return
  const content = readFileSync(taskMdPath, 'utf8')
  if (content.includes('dingtalk-docs.md')) return
  const updated =
    content.trimEnd() +
    '\n\n## 钉钉文档\n\n详见 [dingtalk-docs.md](./dingtalk-docs.md)\n\n'
  writeFileSync(taskMdPath, updated, 'utf8')
  console.error(`已在 task.md 追加钉钉文档引用`)
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const urlArg = argv.find((a) => !a.startsWith('-'))
  if (!urlArg) {
    process.stderr.write('用法: node dingtalkDoc.js <url或nodeId> [--task <tbId>]\n')
    process.exit(1)
  }

  const tbId = parseTaskArg(argv)
  const nodeId = parseNodeId(urlArg)
  process.stderr.write(`正在导出钉钉文档：${nodeId}...\n`)

  const markdown = await exportDocToMarkdown(nodeId)

  if (!tbId) {
    process.stdout.write(markdown)
    return
  }

  // 保存到任务目录并更新 task.md
  const taskDir = resolve(resolveWorkflowRoot(), tbId)
  if (!existsSync(taskDir)) {
    process.stderr.write(`任务目录不存在：${taskDir}\n`)
    process.exit(1)
  }

  const docPath = join(taskDir, 'dingtalk-docs.md')
  writeFileSync(docPath, markdown, 'utf8')
  process.stderr.write(`已保存：${docPath}\n`)

  appendToTaskMd(taskDir)
}

main().catch((err) => {
  process.stderr.write(`错误：${(err as Error).message}\n`)
  process.exit(1)
})
