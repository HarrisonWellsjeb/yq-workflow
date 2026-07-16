import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { generateReport, type TestCaseData, type EvidenceMap } from './e2eReport'

/** agent-browser 操作类型 */
export type ActionType =
  | 'open'
  | 'navigate'
  | 'click'
  | 'fill'
  | 'wait'
  | 'screenshot'
  | 'snapshot'
  | 'upload'
  | 'close'
  | 'console'
  | 'eval'

/** 单个 agent-browser 操作 */
export interface AgentBrowserAction {
  type: ActionType
  url?: string
  selector?: string
  value?: string
  ms?: number
  path?: string
  filePath?: string
  /** 指定 click 的 ARIA role（如 "button"、"link"），不指定则自动探测 */
  role?: string
  /** JS 代码（eval 类型用） */
  js?: string
  /** 执行完此 action 后检查 snapshot 中是否包含指定文本 */
  assertText?: string
  /** snapshot 中不应包含的文本 */
  assertNotText?: string
}

/** issue 分类（来自 dogfood taxonomy） */
export type IssueCategory =
  | 'functional'
  | 'visual'
  | 'ux'
  | 'content'
  | 'performance'
  | 'console'
  | 'accessibility'

/** issue 严重程度 */
export type Severity = 'critical' | 'high' | 'medium' | 'low'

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
  /** issue 分类（探索式测试产出，回归测试可省略） */
  category?: IssueCategory
  /** 严重程度（探索式测试产出，回归测试可省略） */
  severity?: Severity
  /** repro 步骤（编号步骤，映射到截图） */
  reproSteps?: string[]
  /** 分组树路径 */
  groupPath?: string[]
  /** 分组树路径 ID */
  groupIds?: string[]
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
  /** console 错误（如有） */
  consoleErrors?: string[]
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
 * Session 隔离：用 PID 派生唯一 session 名，避免与其它 agent-browser 会话冲突。
 */
const E2E_SESSION = `e2e-${process.pid}`

/**
 * 执行 agent-browser 命令并返回 stdout。
 * 自动注入 --session 保证同一浏览器实例内状态连续。
 * @returns { stdout, stderr, status }
 */
function ab(args: string[]): { stdout: string; stderr: string; status: number } {
  const res = spawnSync('agent-browser', ['--session', E2E_SESSION, ...args], { encoding: 'utf8', timeout: 30000 })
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
 * 从 snapshot 输出中检查是否包含指定文本。
 */
function snapshotContainsText(pattern: string): boolean {
  const res = ab(['snapshot'])
  return res.stdout.includes(pattern)
}

/**
 * 执行单条用例的 actions 序列。
 * @returns { passed, error, screenshots }
 */
function executeStep(step: E2eStep, screenshotsDir: string, isFirstOpen: boolean): StepResult {
  const screenshots: string[] = []
  const consoleErrors: string[] = []
  let screenshotIdx = 0
  let firstOpenDone = !isFirstOpen

  try {
    for (const action of step.actions) {
      switch (action.type) {
        case 'open':
          if (!firstOpenDone) {
            // 首次打开：--headed 启动浏览器
            let openRes = ab(['open', action.url ?? '', '--headed'])
            if (openRes.status !== 0) {
              spawnSync('sleep', ['2'])
              openRes = ab(['open', action.url ?? '', '--headed'])
            }
            firstOpenDone = true
            ab(['wait', '--load', 'networkidle'])
            ab(['wait', '2000'])
          } else {
            // 后续导航：用 navigate 而非 open，保留 SPA 登录态（localStorage / cookies）
            ab(['navigate', action.url ?? ''])
            ab(['wait', '--load', 'networkidle'])
            ab(['wait', '2000'])
          }
          break

        case 'navigate':
          // 显式 navigate：保留 SPA 登录态（localStorage / cookies）
          ab(['navigate', action.url ?? ''])
          ab(['wait', '--load', 'networkidle'])
          ab(['wait', '2000'])
          break

        case 'click': {
          const selector = action.selector ?? ''
          if (action.role) {
            // 显式指定 role
            ab(['find', 'role', action.role, 'click', '--name', selector])
          } else {
            // 自动探测：优先 button → link → text
            const btnRes = ab(['find', 'role', 'button', 'click', '--name', selector])
            if (btnRes.status !== 0) {
              const linkRes = ab(['find', 'role', 'link', 'click', '--name', selector])
              if (linkRes.status !== 0) {
                ab(['find', 'text', selector, 'click'])
              }
            }
          }
          break
        }

        case 'fill': {
          const selector = action.selector ?? ''
          // 优先按 placeholder 匹配，回退按 label 匹配
          const fillRes = ab(['find', 'placeholder', selector, 'fill', action.value ?? ''])
          if (fillRes.status !== 0) {
            ab(['find', 'label', selector, 'fill', action.value ?? ''])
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
          // 重试 3 次，校验文件存在且 > 1KB
          let captured = false
          for (let attempt = 0; attempt < 3; attempt++) {
            ab(['screenshot', fullPath])
            if (existsSync(fullPath) && statSync(fullPath).size > 1024) {
              captured = true
              break
            }
            spawnSync('sleep', ['1'])
          }
          if (captured) {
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

        case 'console': {
          // 检查页面 JS 错误和失败的网络请求
          const errRes = ab(['errors'])
          if (errRes.stdout && !errRes.stdout.includes('✗')) {
            // agent-browser errors 输出 "✗ " 表示无错误，有内容则有错误
            const lines = errRes.stdout.split('\n').filter((l) => l.trim())
            if (lines.length > 0) {
              consoleErrors.push(...lines)
            }
          }
          break
        }

        case 'eval': {
          if (action.js) {
            ab(['eval', '-b', Buffer.from(action.js).toString('base64')])
          }
          break
        }
      }

      // action 级断言：每个 action 执行完后立即检查
      if (action.assertText && !snapshotContainsText(action.assertText)) {
        return {
          id: step.id,
          status: 'fail',
          error: `断言失败：页面中未找到「${action.assertText}」`,
          screenshots,
          consoleErrors,
        }
      }
      if (action.assertNotText && snapshotContainsText(action.assertNotText)) {
        return {
          id: step.id,
          status: 'fail',
          error: `断言失败：页面中包含不应出现的「${action.assertNotText}」`,
          screenshots,
          consoleErrors,
        }
      }
    }

    // 用例级断言
    const assertions: string[] = []
    if (step.assertText) {
      if (!snapshotContainsText(step.assertText)) {
        assertions.push(`断言失败：页面中未找到「${step.assertText}」`)
      }
    }
    if (step.assertNotText && snapshotContainsText(step.assertNotText)) {
      assertions.push(`断言失败：页面中包含不应出现的「${step.assertNotText}」`)
    }

    // console 错误也算失败
    if (consoleErrors.length > 0) {
      assertions.push(`Console 错误：${consoleErrors.join('; ')}`)
    }

    if (assertions.length > 0) {
      return { id: step.id, status: 'fail', error: assertions.join('; '), screenshots, consoleErrors }
    }

    return { id: step.id, status: 'pass', screenshots }
  } catch (e) {
    return {
      id: step.id,
      status: 'fail',
      error: e instanceof Error ? e.message : String(e),
      screenshots,
      consoleErrors,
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
  const videosDir = join(params.outputDir, 'videos')
  mkdirSync(screenshotsDir, { recursive: true })
  mkdirSync(videosDir, { recursive: true })

  // 清理可能残留的浏览器实例
  spawnSync('agent-browser', ['close', '--all'], { encoding: 'utf8', timeout: 5000 })
  spawnSync('sleep', ['1'])

  // 执行每条用例
  const results: StepResult[] = []
  const testData: TestCaseData[] = []
  const evidenceMap: EvidenceMap = {}
  let isFirstOpen = true

  try {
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
        ...(step.category ? { category: step.category } : {}),
        ...(step.severity ? { severity: step.severity } : {}),
        ...(step.reproSteps ? { reproSteps: step.reproSteps } : {}),
        ...(step.groupPath ? { groupPath: step.groupPath } : {}),
        ...(step.groupIds ? { groupIds: step.groupIds } : {}),
      })

      // 构建证据映射（截图 + 视频）
      const evidence: Array<{ file: string; label: string; type?: 'image' | 'video' }> = []

      if (result.screenshots.length > 0) {
        for (let i = 0; i < result.screenshots.length; i++) {
          evidence.push({
            file: result.screenshots[i],
            label: step.reproSteps && step.reproSteps[i]
              ? `${step.id} - ${step.reproSteps[i]}`
              : `${step.id} - ${step.title || `步骤 ${i + 1}`}`,
          })
        }
      }

      // 如果有视频证据（探索阶段产出的）
      if (step.reproSteps) {
        const videoPath = `videos/${step.id}-repro.webm`
        const videoFullPath = join(videosDir, `${step.id}-repro.webm`)
        if (existsSync(videoFullPath)) {
          evidence.push({ file: videoPath, label: `${step.id} - 录屏`, type: 'video' })
        }
      }

      if (evidence.length > 0) {
        evidenceMap[step.id] = evidence
      }
    }
  } catch (e) {
    process.stderr.write(`[e2e] 执行中断: ${e instanceof Error ? e.message : String(e)}\n`)
  } finally {
    // 无论成功还是异常，都关闭浏览器
    ab(['close'])
  }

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
