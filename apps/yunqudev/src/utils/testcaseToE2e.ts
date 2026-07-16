import type { TbTestcase, TbTestStep } from '@yq-workflow/teambition'
import type { AgentBrowserAction, E2eStep } from './e2eRun'

/**
 * 将 Teambition 测试步骤的自然语言描述解析为 agent-browser 操作序列。
 *
 * 解析策略（按优先级）：
 * 1. 输入类："输入"/"填写"/"设置为" → fill
 * 2. 点击类："点击"/"选择"/"查看"/"打开"/"进入"/"切换"/"勾选" → click
 * 3. 等待类："等待"/"加载完成" → wait
 * 4. 滚动类："滚动"/"下滑"/"上滑" → scroll（用 eval）
 * 5. 兜底：截图记录
 *
 * 每步的 expected 字段 → assertText 断言（附加到该步最后一个 action）。
 */
function parseStepActions(step: TbTestStep): AgentBrowserAction[] {
  const actions: AgentBrowserAction[] = []
  const desc = step.desc.trim()

  // 输入类
  if (/输入|填写|填入|设置为|键入/.test(desc)) {
    const valueMatch =
      desc.match(/[「"'"](.+?)[」'""]/) ||
      desc.match(/(?:输入|填写|填入|键入)\s*(.+?)(?:[，,。；;]|$)/)
    const labelMatch =
      desc.match(/在(.+?)[中里]?[输入填写填入键入]/) ||
      desc.match(/(.+?)框|(.+?)栏|(.+?)框/) ||
      desc.match(/(.+?)输入/)

    const target =
      labelMatch?.[1]?.trim() ||
      labelMatch?.[2]?.trim() ||
      labelMatch?.[3]?.trim() ||
      desc.slice(0, 20)
    const value = valueMatch?.[1]?.trim() || 'test_value'

    actions.push({
      type: 'fill',
      selector: target,
      value,
    })
  }
  // 点击/选择/查看类
  else if (/点击|选择|查看|打开|进入|切换|勾选|按下|右键|双击/.test(desc)) {
    const targetMatch =
      desc.match(/[「"'"](.+?)[」'""]/) ||
      desc.match(/(?:点击|选择|查看|打开|进入|切换|勾选|按下|双击|右键)\s*(.+?)(?:[，,。；;]|$)/)
    const target = targetMatch?.[1]?.trim() || desc.slice(0, 30)

    actions.push({
      type: 'click',
      selector: target,
    })
  }
  // 等待类
  else if (/等待|加载完成|加载完毕|稍等/.test(desc)) {
    actions.push({ type: 'wait', ms: 2000 })
  }
  // 滚动
  else if (/滚动|下滑|上滑|下拉/.test(desc)) {
    const direction = /上/.test(desc) ? 'up' : 'down'
    actions.push({
      type: 'eval',
      js: `window.scrollBy(0, ${direction === 'up' ? '-' : ''}500)`,
    })
  }

  // 预期结果 → 断言
  if (step.expected && step.expected.trim() && step.expected.trim() !== 'null') {
    const exp = step.expected.trim()

    // 不应出现的文本
    if (/不能|不应该|不出现|无错误|报错|不允许/.test(exp)) {
      actions.push({ type: 'snapshot', assertNotText: '错误' })
    } else {
      // 提取预期中的关键文本
      const lines = exp.split('\n').filter((l) => l.trim())
      for (const line of lines.slice(0, 2)) {
        const textMatch =
          line.match(/[「"'【】](.+?)[」'"】]/) ||
          line.match(/([\u4e00-\u9fa5a-zA-Z][\u4e00-\u9fa5a-zA-Z0-9\s]{1,20})/)

        if (textMatch && textMatch[1] && textMatch[1].length >= 2 && textMatch[1].length <= 30) {
          // 附加到最后一个 action，或单独 snapshot
          if (actions.length > 0 && !actions[actions.length - 1].assertText) {
            actions[actions.length - 1].assertText = textMatch[1].trim()
          } else {
            actions.push({ type: 'snapshot', assertText: textMatch[1].trim() })
          }
          break
        }
      }
    }
  }

  // 兜底：截图
  if (actions.length === 0) {
    actions.push({ type: 'screenshot' })
  }

  return actions
}

/**
 * 将单条 Teambition 用例转换为 E2eStep。
 */
export function testcaseToE2eStep(tc: TbTestcase): E2eStep {
  const actions: AgentBrowserAction[] = []

  for (const step of tc.steps) {
    actions.push(...parseStepActions(step))
  }

  // 每条用例末尾：检查 console 错误 + 截图
  actions.push({ type: 'console' })
  actions.push({ type: 'screenshot' })

  // 从预期结果中提取用例级断言
  const allExpected = tc.steps.map((s) => s.expected).filter(Boolean).join(' ')
  const assertText = extractAssertText(allExpected)

  return {
    id: tc.id,
    module: tc.groupPath.join(' / '),
    priority: tc.priority,
    title: tc.title,
    given: tc.precondition || '',
    when: tc.steps.map((s) => s.desc),
    then: tc.steps.map((s) => s.expected).filter(Boolean).join('; '),
    actions,
    ...(assertText ? { assertText } : {}),
    tags: tc.groupPath,
    ...(tc.groupPath.length > 0 ? { groupPath: tc.groupPath } : {}),
    ...(tc.groupIds.length > 0 ? { groupIds: tc.groupIds } : {}),
    reproSteps: tc.steps.map((s) => s.desc),
  }
}

/**
 * 从自然语言预期结果中提取最可靠的断言文本。
 * 策略：优先提取引号/括号内的文本，其次提取明确的状态描述。
 */
function extractAssertText(expected: string): string | undefined {
  if (!expected || expected.trim().length < 2) return undefined

  // 引号/括号内文本
  const quoted = expected.match(/[「"'【](.+?)[」'"】]/)
  if (quoted?.[1] && quoted[1].length >= 2 && quoted[1].length <= 30) {
    return quoted[1].trim()
  }

  // "XXX成功" 模式
  const success = expected.match(/([\u4e00-\u9fa5]{2,8})成功/)
  if (success?.[1]) return success[1] + '成功'

  return undefined
}

/**
 * 批量将 Teambition 用例转换为 E2eStep[]。
 * 支持按优先级、模块过滤。
 */
export function testcasesToE2eSteps(
  testcases: TbTestcase[],
  options?: {
    priority?: 'P0' | 'P1' | 'P2'
    module?: string
  },
): E2eStep[] {
  let filtered = testcases
  if (options?.priority) {
    filtered = filtered.filter((tc) => tc.priority === options.priority)
  }
  if (options?.module) {
    filtered = filtered.filter((tc) => tc.module.includes(options.module!))
  }

  return filtered.map(testcaseToE2eStep)
}

/**
 * 统计转换质量：可执行步骤 vs 截图兜底。
 */
export function analyzeConversion(steps: E2eStep[]): {
  totalSteps: number
  clickSteps: number
  fillSteps: number
  assertSteps: number
  screenshotFallback: number
  fallbackRate: string
} {
  let totalSteps = 0
  let clickSteps = 0
  let fillSteps = 0
  let assertSteps = 0
  let screenshotFallback = 0

  for (const step of steps) {
    for (const action of step.actions) {
      totalSteps++
      if (action.type === 'click') clickSteps++
      else if (action.type === 'fill') fillSteps++
      else if (action.type === 'snapshot' && (action.assertText || action.assertNotText)) assertSteps++
      else if (action.type === 'screenshot') screenshotFallback++
    }
  }

  return {
    totalSteps,
    clickSteps,
    fillSteps,
    assertSteps,
    screenshotFallback,
    fallbackRate: totalSteps > 0 ? `${Math.round((screenshotFallback / totalSteps) * 100)}%` : '0%',
  }
}
