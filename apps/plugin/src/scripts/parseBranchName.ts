#!/usr/bin/env node
// 解析当前分支名为 { type, version, ticket }，输出 JSON。纯函数在 utils/parseBranchName.mjs。
import { spawnSync } from 'node:child_process'
import { parseBranchName } from '../utils/parseBranchName'

/**
 * 解析命令行参数为 { key: value }；booleans 中的 key 视为布尔开关（不带值，出现即 true）。
 * @param argv 原始 argv
 * @param booleans 视为布尔开关的 key 集合
 * @returns 解析后的标志
 */
const parseArgs = (
  argv: string[],
  booleans: string[] = [],
): Record<string, string | boolean> => {
  const args: Record<string, string | boolean> = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i]!.startsWith('--')) {
      const key = argv[i]!.slice(2)
      if (booleans.includes(key)) {
        args[key] = true
      } else {
        args[key] = argv[i + 1]!
        i++
      }
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
let branch = args['branch'] as string | undefined
if (!branch) {
  branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    encoding: 'utf8',
  }).stdout.trim()
}
const parsed = parseBranchName(branch)
if (!parsed) {
  console.error(`分支 ${branch} 不符合 {type}-{version}-{ticket} 规范（如 fix-5.9.1-LTNQ-19995）`)
  process.exit(1)
}
console.log(JSON.stringify(parsed))
