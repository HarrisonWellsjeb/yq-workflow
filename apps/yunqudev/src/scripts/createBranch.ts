#!/usr/bin/env node
// 根据已落盘的任务详情创建并切换到符合规范的分支。
// 逻辑：workflow/<id>/task.json → sfcName/sprintId → 分支 type + originBranch → 分支名 → git fetch + checkout。
// sprintId → originBranch 映射来自 .yunqudev/cache/sprintId2branch.md；缺失时查迭代名智能推荐或 --origin-branch 提供（自动追加映射）。
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { resolveWorkflowRoot, resolveCacheDir } from '../utils/projectRoot'
import { searchSprint } from '@yq-workflow/teambition'
import { matchOriginBranch } from '../utils/matchOriginBranch'

const __dirname = dirname(fileURLToPath(import.meta.url))
const workflowRoot = resolveWorkflowRoot()
const sprintMapPath = resolve(resolveCacheDir(), 'sprintId2branch.md')

// 缺失 sprintId 映射时的退出码（skill 据此走 AskUserQuestion 兜底）
const EXIT_NO_MAPPING = 2

/** 任务详情（task.json）的形态。 */
interface TaskData {
  sfcName?: string
  sprintId?: string
  projectId?: string
}

/** 落盘的分支元信息（branch.json）形态。 */
interface BranchMeta {
  branch: string
  targetBranch: string
  version: string
  type: 'fix' | 'dev'
  ticket: string
}

/**
 * 解析命令行参数为 { key: value }；booleans 中的 key 视为布尔开关（不带值，出现即 true）。
 * @param argv 原始 argv
 * @param booleans 视为布尔开关的 key 集合
 * @returns 解析后的标志
 */
const parseArgs = (argv: string[], booleans: string[] = []): Record<string, string | boolean> => {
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

/**
 * 从 sprintId2branch.md 查 sprintId → originBranch（如 release-5.9.1）；未命中返回 undefined。
 * 映射表位于项目级 .yunqudev/cache/sprintId2branch.md。
 * @param sprintId 迭代/版本 id
 * @returns originBranch 或 undefined
 */
const findOriginBranch = (sprintId: string): string | undefined => {
  if (!existsSync(sprintMapPath)) return undefined
  const lines = readFileSync(sprintMapPath, 'utf8').split('\n')
  for (const line of lines) {
    const parts = line.split('|')
    if (parts.length >= 3 && parts[1] === sprintId) {
      return parts[2]!.trim()
    }
  }
  return undefined
}

/**
 * 任务类型 → 分支 type（缺陷=fix，其余=dev）。
 * @param sfcName 任务类型名
 * @returns 分支 type
 */
const toBranchType = (sfcName: string): 'fix' | 'dev' => (sfcName === '缺陷' ? 'fix' : 'dev')

// 在调用方工作目录（开发仓库）执行 git，输出直接继承到终端
const git = (args: string[]): SpawnSyncReturns<Buffer> =>
  spawnSync('git', args, { stdio: 'inherit' })

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2), ['dry-run'])

  // 1. 必填校验
  if (!args['short-id']) {
    console.error('缺少必填参数：short-id')
    console.error(
      '用法: node createBranch.js --short-id <id> [--origin-branch <release-x.y.z>] [--dry-run]',
    )
    console.error('示例: node createBranch.js --short-id LTNQ-19995')
    console.error('      node createBranch.js --short-id LTNQ-19995 --origin-branch release-5.9.1')
    process.exit(1)
  }

  const shortId = args['short-id'] as string
  const dryRun = args['dry-run'] === true

  // 2. 读任务详情
  const taskPath = resolve(workflowRoot, shortId, 'task.json')
  if (!existsSync(taskPath)) {
    console.error(`任务数据不存在：${taskPath}（请先 /start ${shortId} 落盘任务）`)
    process.exit(1)
  }
  const task = JSON.parse(readFileSync(taskPath, 'utf8')) as TaskData

  // 3. 推导 type + originBranch + 分支名
  const type = toBranchType(task.sfcName ?? '')
  let originBranch = findOriginBranch(task.sprintId ?? '')
  if (!originBranch) {
    if (args['origin-branch']) {
      originBranch = args['origin-branch'] as string
      mkdirSync(dirname(sprintMapPath), { recursive: true })
      appendFileSync(sprintMapPath, `|${task.sprintId}|${originBranch}\n`, 'utf8')
      console.error(`已追加映射：${task.sprintId} → ${originBranch}（项目级 ${sprintMapPath}）`)
    } else {
      // 无映射：查迭代名 + 匹配远程 release 分支，输出推荐候选（失败不阻断）
      console.error(`sprintId ${task.sprintId} 无 originBranch 映射。`)
      try {
        const sprintRes = (await searchSprint(task.projectId ?? '', {
          sprintIds: task.sprintId,
        })) as { result?: Array<{ id: string; name: string }> }
        const sprintName = sprintRes.result?.[0]?.name
        if (sprintName) {
          console.error(`迭代名称: ${sprintName}`)
          const remoteBranches = spawnSync('git', ['branch', '-r'], { encoding: 'utf8' })
            .stdout.split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
          const { best, candidates } = matchOriginBranch(sprintName, remoteBranches)
          if (best) {
            console.error(`推荐 originBranch: ${best}`)
            if (candidates.length > 1) {
              console.error(`候选: ${candidates.join(', ')}`)
            }
          } else if (candidates.length > 0) {
            console.error(`候选: ${candidates.join(', ')}`)
          } else {
            console.error('未匹配到 release 分支，请手动提供。')
          }
        }
      } catch (err) {
        console.error(`（查迭代/匹配分支失败，跳过推荐：${(err as Error).message}）`)
      }
      console.error('请用 --origin-branch <release-x.y.z> 提供，必须询问用户确认。')
      process.exit(EXIT_NO_MAPPING)
    }
  }
  const version = originBranch.replace(/^release-/, '')
  const branch = `${type}-${version}-${shortId}`

  console.error(`type         : ${type}`)
  console.error(`originBranch : ${originBranch}`)
  console.error(`branch       : ${branch}`)

  if (dryRun) {
    console.error('（--dry-run，未执行 git 操作）')
    process.exit(0)
  }

  // 4. git fetch + checkout（分支已存在则直接切换，否则从 origin 新建）
  const run = (label: string, gitArgs: string[]): void => {
    const r = git(gitArgs)
    if (r.status !== 0) {
      console.error(`${label} 失败（git exit ${r.status}）`)
      process.exit(1)
    }
  }

  run('git fetch', ['fetch'])
  const branchExists = git(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0
  if (branchExists) {
    run('git checkout', ['checkout', branch])
  } else {
    run('git checkout -b', ['checkout', '-b', branch, `origin/${originBranch}`])
  }

  console.error(`已切换到分支 ${branch}`)

  // 5. 持久化分支元信息（branch.json），供后续 commit/mr 读取，避免重复解析
  const branchMeta: BranchMeta = {
    branch,
    targetBranch: originBranch,
    version,
    type,
    ticket: shortId,
  }
  const branchMetaPath = resolve(workflowRoot, shortId, 'branch.json')
  writeFileSync(branchMetaPath, JSON.stringify(branchMeta, null, 2) + '\n', 'utf8')
  console.error(`已写入分支元信息：${branchMetaPath}`)
}

void main()
