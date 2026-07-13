import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { generateReport, type TestCaseData, type EvidenceMap } from './e2eReport'

/** agent-browser 操作类型 */
export type ActionType =
  | 'open'
  | 'click'
  | 'fill'
  | 'wait'
  | 'screenshot'
  | 'snapshot'
  | 'upload'
  | 'close'
  | 'record_start'
  | 'record_stop'

/** 单个 agent-browser 操作 */
export interface AgentBrowserAction {
  type: ActionType
  url?: string
  selector?: string
  value?: string
  ms?: number
  path?: string
  filePath?: string
  videoPath?: string
  /** 执行完 actions 后检查 snapshot 中是否包含指定文本 */
  assertText?: string
  /** snapshot 中不应包含的文本 */
  assertNotText?: string
}

/** 单条测试用例（含操作序列） */
export interface E2eStep {
  id: string
  module: string
  priority: 'P0' | 'P1' | 'P2'
  title: string
  given: string
  when: string[]
  then: string
  /** agent-browser 操作序列 */
  actions: AgentBrowserAction[]
  /** 用例级别的断言（执行完所有 actions 后检查） */
  assertText?: string
  assertNotText?: string
  /** 额外数据（如测试数据描述） */
  data?: string
  tags?: string[]
}

/** E2E 测试执行参数 */
export interface E2eRunParams {
  /** 任务 ID */
  tbId: string
  /** 被测前端地址 */
  baseUrl: string
  /** 报告标题 */
  title: string
  /** 报告副标题 */
  subtitle: string
  /** 输出目录（.yunqudev/workflow/<tbId>/test-report/） */
  outputDir: string
  /** 测试步骤 */
  steps: E2eStep[]
}

/** 单条用例执行结果 */
export interface StepResult {
  id: string
  status: 'pass' | 'fail'
  error?: string
  screenshots: string[]
}

/** 整体执行结果 */
export interface E2eRunResult {
  ok: boolean
  total: number
  passed: number
  failed: number
  passRate: string
  reportPath: string
  details: StepResult[]
}

/**
 * 执行 agent-browser 命令并返回 stdout。
 * @returns { stdout, stderr, status }
 */
function ab(args: string[]): { stdout: string; stderr: string; status: number } {
  const res = spawnSync('agent-browser', args, { encoding: 'utf8', timeout: 30000 })
  if (process.env.E2E_DEBUG) {
    process.stderr.write(`[ab] ${args.join(' ')} → status=${res.status} stdout=${res.stdout?.length ?? 0}chars stderr=${res.stderr?.trim() ?? ''}\n`)
  }
  return {
    stdout: res.stdout?.trim() ?? '',
    stderr: res.stderr?.trim() ?? '',
    status: res.status ?? 1,
  }
}

/**
 * 检查 agent-browser 是否可用。
 * @returns 可用返回 null，不可用返回错误信息
 */
export function checkAgentBrowser(): string | null {
  const res = spawnSync('agent-browser', ['--version'], { encoding: 'utf8', timeout: 5000 })
  if (res.status !== 0 && !res.stdout?.trim()) {
    return 'agent-browser 未安装或不在 PATH 中。请先安装：npm install -g agent-browser'
  }
  return null
}

/**
 * 从 snapshot -i 的输出中，按可见文本匹配元素并返回 ref（@eN 格式）。
 * snapshot -i 输出行格式：`button "登录" [ref=e4]` 或 `textbox "请输入用户名" [ref=e5]`
 */
function findRefByText(snapshotOutput: string, text: string): string | null {
  const lines = snapshotOutput.split('\n')
  for (const line of lines) {
    if (line.includes(text)) {
      const m = line.match(/\[ref=e(\d+)\]/)
      if (m) return `@e${m[1]}`
    }
  }
  return null
}

/**
 * 从 snapshot 输出中检查是否包含指定文本。
 */
function snapshotContainsText(pattern: string): boolean {
  const res = ab(['snapshot'])
  const text = res.stdout
  return text.includes(pattern)
}

/**
 * 执行单条用例的 actions 序列。
 * @returns { passed, error, screenshots }
 */
function executeStep(step: E2eStep, screenshotsDir: string, isFirstOpen: boolean): StepResult {
  const screenshots: string[] = []
  let screenshotIdx = 0
  let firstOpenDone = !isFirstOpen

  try {
    for (const action of step.actions) {
      switch (action.type) {
        case 'open':
          if (!firstOpenDone) {
            let openRes = ab(['open', action.url ?? '', '--headed'])
            if (openRes.status !== 0) {
              spawnSync('sleep', ['2'])
              openRes = ab(['open', action.url ?? '', '--headed'])
            }
            firstOpenDone = true
          } else {
            ab(['open', action.url ?? ''])
          }
          ab(['wait', '2000'])
          break

        case 'click': {
          const ref = findRefByText(ab(['snapshot']).stdout, action.selector ?? '')
          if (ref) {
            ab(['click', ref])
          } else {
            ab(['click', action.selector ?? ''])
          }
          break
        }

        case 'fill': {
          const ref = findRefByText(ab(['snapshot']).stdout, action.selector ?? '')
          if (ref) {
            ab(['fill', ref, action.value ?? ''])
          } else {
            ab(['fill', action.selector ?? '', action.value ?? ''])
          }
          break
        }

        case 'wait':
          ab(['wait', String(action.ms ?? 1000)])
          break

        case 'screenshot': {
          screenshotIdx++
          const filename = action.path ?? `${step.id}-${screenshotIdx}.png`
          const fullPath = join(screenshotsDir, filename)
          ab(['screenshot', fullPath])
          if (existsSync(fullPath)) {
            screenshots.push(`screenshots/${filename}`)
          }
          break
        }

        case 'snapshot':
          ab(['snapshot'])
          break

        case 'upload':
          ab(['upload', action.selector ?? 'input[type=file]', action.filePath ?? ''])
          ab(['wait', '3000'])
          break

        case 'close':
          ab(['close'])
          break

        case 'record_start':
          if (action.videoPath) ab(['record', 'start', action.videoPath])
          break

        case 'record_stop':
          ab(['record', 'stop'])
          break
      }
    }

    // 用例级断言
    const assertions: string[] = []
    if (step.assertText) {
      if (!snapshotContainsText(step.assertText)) {
        assertions.push(`断言失败：页面中未找到「${step.assertText}」`)
      }
    }
    // 也检查 action 级别的断言（最后一个 assertText/assertNotText）
    const lastAction = step.actions[step.actions.length - 1]
    if (lastAction?.assertText && !snapshotContainsText(lastAction.assertText)) {
      assertions.push(`断言失败：页面中未找到「${lastAction.assertText}」`)
    }
    if (lastAction?.assertNotText && snapshotContainsText(lastAction.assertNotText)) {
      assertions.push(`断言失败：页面中包含不应出现的「${lastAction.assertNotText}」`)
    }
    if (step.assertNotText && snapshotContainsText(step.assertNotText)) {
      assertions.push(`断言失败：页面中包含不应出现的「${step.assertNotText}」`)
    }

    if (assertions.length > 0) {
      return { id: step.id, status: 'fail', error: assertions.join('; '), screenshots }
    }

    return { id: step.id, status: 'pass', screenshots }
  } catch (e) {
    return {
      id: step.id,
      status: 'fail',
      error: e instanceof Error ? e.message : String(e),
      screenshots,
    }
  }
}

/**
 * 执行完整 E2E 测试计划：逐条执行 agent-browser → 截图 → 断言 → 生成 Linear HTML 报告 → 自动打开。
 */
export function runE2e(params: E2eRunParams): E2eRunResult {
  const checkErr = checkAgentBrowser()
  if (checkErr) {
    return {
      ok: false,
      total: 0,
      passed: 0,
      failed: 0,
      passRate: '0%',
      reportPath: '',
      details: [],
    }
  }

  const screenshotsDir = join(params.outputDir, 'screenshots')
  mkdirSync(screenshotsDir, { recursive: true })

  // 关闭可能残留的浏览器实例
  ab(['close'])

  // 等待浏览器进程完全退出
  spawnSync('sleep', ['1'])

  // 执行每条用例
  const results: StepResult[] = []
  const testData: TestCaseData[] = []
  const evidenceMap: EvidenceMap = {}
  let isFirstOpen = true

  for (const step of params.steps) {
    const result = executeStep(step, screenshotsDir, isFirstOpen)
    isFirstOpen = false
    results.push(result)

    testData.push({
      module: step.module,
      id: step.id,
      priority: step.priority,
      auto: '已覆盖',
      status: result.status,
      assignee: 'AI',
      title: step.title,
      tags: step.tags ?? [],
      given: step.given,
      when: step.when,
      then: step.then,
      ...(step.data ? { data: step.data } : {}),
      ...(result.error ? { bug: result.error } : {}),
    })

    if (result.screenshots.length > 0) {
      evidenceMap[step.id] = result.screenshots.map((file, i) => ({
        file,
        label: `${step.id} - 步骤 ${i + 1}`,
      }))
    }
  }

  // 关闭浏览器
  ab(['close'])

  // 生成报告
  const reportPath = generateReport({
    outputDir: params.outputDir,
    title: params.title,
    subtitle: params.subtitle,
    taskId: params.tbId,
    testData,
    evidenceMap,
  })

  const passed = results.filter((r) => r.status === 'pass').length
  const failed = results.filter((r) => r.status === 'fail').length
  const total = results.length
  const passRate = total > 0 ? `${Math.round((passed / total) * 100)}%` : '0%'

  return {
    ok: true,
    total,
    passed,
    failed,
    passRate,
    reportPath,
    details: results,
  }
}
