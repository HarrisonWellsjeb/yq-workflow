#!/usr/bin/env node

/**
 * gen-yaml.mjs — 将拉取的 Teambition 用例转为冒烟测试 YAML
 *
 * 核心策略：
 *   Teambition 用例的 steps[].desc 是自然语言操作描述（如"点击编辑用户"）
 *   这里将其转为 agent-browser 的语义定位操作：
 *   - 含"点击"/"查看"/"打开" → click
 *   - 含"输入"/"填写" → fill
 *   - 含"检查"/"验证"/"确认" → assert
 *   - 每步的 expected → assert
 *
 * 用法：
 *   node gen-yaml.mjs                         # 交互选择
 *   node gen-yaml.mjs --module 工作台          # 按模块
 *   node gen-yaml.mjs --priority P0           # 按优先级
 *   node gen-yaml.mjs --module 工作台 --priority P0
 *   node gen-yaml.mjs --all                   # 全部生成
 */

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createInterface } from 'node:readline'
import yaml from 'js-yaml'

const ROOT = import.meta.dirname
const FETCHED_DIR = join(ROOT, 'fetched')
const CASES_DIR = join(ROOT, 'cases')

function ask(q) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((r) => rl.question(q, (a) => { rl.close(); r(a.trim()) }))
}

// ── 加载用例数据 ──

function loadTestcases() {
  const files = readdirSync(FETCHED_DIR).filter(f => f.endsWith('.json'))
  if (files.length === 0) {
    console.error('✗ 没有找到用例数据。先运行 fetch-testcases.mjs')
    process.exit(1)
  }
  const all = []
  for (const f of files) {
    const data = JSON.parse(readFileSync(join(FETCHED_DIR, f), 'utf8'))
    all.push(...data.cases)
  }
  return all
}

// ── 自然语言步骤 → agent-browser 操作 ──

function parseStep(desc, expected) {
  const d = desc.trim()
  const steps = []

  // 输入类
  if (/输入|填写|填入|设置为/.test(d)) {
    // 尝试提取输入值：引号内、或"输入X"中的X
    const valueMatch = d.match(/[「"'"](.+?)[」'""]/) || d.match(/输入\s*(.+?)(?:[，,。]|$)/)
    const labelMatch = d.match(/在(.+?)[中里]?[输入填写填入]/) || d.match(/(.+?)输入/)
    steps.push({
      fill: {
        placeholder: labelMatch?.[1]?.trim() || d.slice(0, 20),
        value: valueMatch?.[1]?.trim() || 'test_value'
      }
    })
  }
  // 点击/选择/查看类
  else if (/点击|选择|查看|打开|进入|切换|勾选|按下|点击右键/.test(d)) {
    // 提取目标文本
    const targetMatch = d.match(/[「"'"](.+?)[」'""]/)
      || d.match(/(?:点击|选择|查看|打开|进入|切换|勾选)\s*(.+?)(?:[，,。；;]|$)/)
    const target = targetMatch?.[1]?.trim() || d.slice(0, 30)
    steps.push({ click: { text: target } })
  }
  // 等待类
  else if (/等待|加载完成|加载完毕/.test(d)) {
    steps.push({ wait: { networkidle: true } })
  }
  // 滚动
  else if (/滚动|下滑|上滑/.test(d)) {
    steps.push({ scroll: { direction: /上/.test(d) ? 'up' : 'down', distance: 300 } })
  }

  // 预期结果转断言
  if (expected && expected.trim() && expected.trim() !== 'null') {
    const exp = expected.trim()
    // 如果预期是"准确显示"之类的，检查不含错误
    if (/准确显示|正确显示|正常显示|显示完整|显示准确/.test(exp)) {
      // 太笼统不做断言，靠 checkErrors
    } else if (/不能|不应该|不出现|无错误|报错/.test(exp)) {
      // 提取不应出现的文本
      steps.push({ assertNot: { text: '错误' } })
    } else {
      // 提取预期中的关键文本（取第一行或引号内文本）
      const lines = exp.split('\n').filter(l => l.trim())
      for (const line of lines.slice(0, 2)) {
        const textMatch = line.match(/[「"'"](.+?)[」'""]/) || line.match(/[\u4e00-\u9fa5a-zA-Z]{2,}/)
        if (textMatch && textMatch[1]?.length >= 2 && textMatch[1].length <= 30) {
          steps.push({ assert: { text: textMatch[1] } })
          break
        }
      }
    }
  }

  // 兜底：如果没识别出任何操作，截图记录
  if (steps.length === 0) {
    steps.push({ screenshot: true })
  }

  return steps
}

// ── 用例 → YAML case ──

function testcaseToYamlCase(tc) {
  const steps = []

  // 前置条件 → 备注（不做操作）
  if (tc.precondition) {
    // 如果前置条件是"已登录"或"在某页面"，尝试导航
    if (/已登录|登录后/.test(tc.precondition) && steps.length === 0) {
      // 跳过，登录由前置用例处理
    }
    if (/在(.+?)页面|进入(.+?)[页面页]/.test(tc.precondition)) {
      // 不自动导航，因为不知道 URL
    }
  }

  // 步骤
  for (const step of tc.steps) {
    const parsed = parseStep(step.desc, step.expected)
    steps.push(...parsed)
  }

  // 每条用例末尾检查错误 + 截图
  steps.push({ checkErrors: true })
  if (!steps.some(s => s.screenshot)) {
    steps.push({ screenshot: true })
  }

  return {
    name: tc.title,
    priority: tc.priority,
    module: tc.module,
    given: tc.precondition || '',
    when: tc.steps.map(s => s.desc),
    then: tc.steps.map(s => s.expected).filter(Boolean).join('; '),
    steps,
  }
}

// ── 主流程 ──

async function main() {
  const allCases = loadTestcases()
  console.log(`\n📋 共 ${allCases.length} 条用例\n`)

  // 参数过滤
  const args = process.argv.slice(2)
  const modIdx = args.indexOf('--module')
  const priIdx = args.indexOf('--priority')
  const allFlag = args.includes('--all')

  const filterModule = modIdx >= 0 ? args[modIdx + 1] : null
  const filterPriority = priIdx >= 0 ? args[priIdx + 1] : null

  let selected = allCases
  if (filterModule) selected = selected.filter(c => c.module.includes(filterModule))
  if (filterPriority) selected = selected.filter(c => c.priority === filterPriority)

  // 交互选择
  if (!allFlag && !filterModule && !filterPriority) {
    // 显示模块列表
    const modules = {}
    for (const c of allCases) modules[c.module] = (modules[c.module] || 0) + 1
    const sorted = Object.entries(modules).sort((a, b) => b[1] - a[1])

    console.log('模块分布:')
    sorted.forEach(([mod, count], i) => console.log(`  ${i + 1}. ${mod} (${count}条)`))
    console.log(`  0. 全部 (${allCases.length}条)`)

    const choice = await ask('\n选择模块编号 (回车=全部): ')
    if (choice && choice !== '0') {
      const idx = parseInt(choice) - 1
      if (idx >= 0 && idx < sorted.length) {
        selected = allCases.filter(c => c.module === sorted[idx][0])
      }
    }

    console.log(`\n  1. 仅 P0 (冒烟)`)
    console.log(`  2. P0 + P1`)
    console.log(`  3. 全部`)
    const pChoice = await ask('优先级范围 (回车=1): ')
    if (pChoice === '2') selected = selected.filter(c => c.priority !== 'P2')
    else if (pChoice !== '3') selected = selected.filter(c => c.priority === 'P0')
  }

  if (selected.length === 0) {
    console.error('✗ 没有匹配的用例')
    process.exit(1)
  }

  console.log(`\n🔧 转换 ${selected.length} 条用例为 YAML...`)

  // 按模块分组
  const groups = {}
  for (const tc of selected) {
    if (!groups[tc.module]) groups[tc.module] = []
    groups[tc.module].push(testcaseToYamlCase(tc))
  }

  // 生成 YAML
  const yamlCases = []
  for (const [mod, cases] of Object.entries(groups)) {
    yamlCases.push(...cases)
  }

  const yamlDoc = {
    baseUrl: '__ASK__',
    suite: `冒烟测试 - ${filterModule || '全部模块'}`,
    description: `从 Teambition 自动生成 ${selected.length} 条`,
    cases: yamlCases,
  }

  if (!existsSync(CASES_DIR)) {
    import('node:fs').then(({ mkdirSync }) => mkdirSync(CASES_DIR, { recursive: true }))
  }

  const fileName = `tb-${filterModule || 'all'}-${filterPriority || 'all'}.yaml`.replace(/\s+/g, '-')
  const outPath = join(CASES_DIR, fileName)
  writeFileSync(outPath, yaml.dump(yamlDoc, { lineWidth: 120 }))

  console.log(`\n✅ 已生成: ${outPath}`)
  console.log(`   ${yamlCases.length} 条用例, ${Object.keys(groups).length} 个模块`)

  // 统计步骤识别率
  let totalSteps = 0
  let clickSteps = 0
  let fillSteps = 0
  let assertSteps = 0
  let screenshotOnly = 0
  for (const c of yamlCases) {
    for (const s of c.steps) {
      totalSteps++
      if (s.click) clickSteps++
      else if (s.fill) fillSteps++
      else if (s.assert || s.assertNot) assertSteps++
      else if (s.screenshot && Object.keys(s).length === 1) screenshotOnly++
    }
  }
  console.log(`\n   步骤识别: click=${clickSteps}  fill=${fillSteps}  assert=${assertSteps}  截图兜底=${screenshotOnly}  总计=${totalSteps}`)
  console.log(`   (兜底率 ${Math.round(screenshotOnly / totalSteps * 100)}% — 这些步骤需要手动补充)`)
}

main().catch(e => {
  console.error('失败:', e.message)
  process.exit(1)
})
