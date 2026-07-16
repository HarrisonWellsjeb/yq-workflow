#!/usr/bin/env node

/**
 * agent-browser 冒烟测试运行器
 *
 * YAML 用例 → agent-browser 语义操作 → 结果 + HTML 报告
 *
 * 用法：
 *   node run.mjs                        # 交互式选目录 + 问 URL
 *   node run.mjs cases/login.yaml       # 指定文件
 *   node run.mjs cases/                 # 跑目录下全部
 *   node run.mjs --headed cases/        # 显示浏览器
 *   node run.mjs --baseUrl http://...   # 跳过问 URL
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { resolve, join, basename } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import yaml from 'js-yaml'

// ── 工具函数 ──

const ROOT = import.meta.dirname
const REPORT_DIR = join(ROOT, 'report')

function ask(q) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise((r) => rl.question(q, (a) => { rl.close(); r(a.trim()) }))
}

function ab(args, opts = {}) {
  const res = spawnSync('agent-browser', args, {
    encoding: 'utf8',
    timeout: opts.timeout ?? 30000,
    env: process.env,
  })
  return {
    stdout: res.stdout?.trim() ?? '',
    stderr: res.stderr?.trim() ?? '',
    status: res.status ?? 1,
  }
}

function collectYamls(arg) {
  if (!arg) {
    const dir = join(ROOT, 'cases')
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter(f => f.endsWith('.yaml') || f.endsWith('.yml'))
      .sort().map(f => join(dir, f))
  }
  // 单文件
  if (existsSync(arg) && !arg.endsWith('/')) return [resolve(arg)]
  // 目录
  if (existsSync(arg)) {
    return readdirSync(arg).filter(f => f.endsWith('.yaml') || f.endsWith('.yml'))
      .sort().map(f => join(arg, f))
  }
  console.error('路径不存在:', arg)
  return []
}

// ── 步骤执行器 ──

function execStep(step, ctx) {
  const { baseUrl } = ctx

  // open: 拼接 baseUrl + path，首次启动浏览器
  if (step.open !== undefined) {
    const url = baseUrl + step.open
    if (!ctx.opened) {
      const openArgs = process.argv.includes('--headed')
        ? ['open', url, '--headed']
        : ['open', url]
      let r = ab(openArgs)
      if (r.status !== 0) {
        spawnSync('sleep', ['2'])
        r = ab(openArgs)
      }
      ctx.opened = true
    } else {
      ab(['navigate', url])
    }
    ab(['wait', '--load', 'networkidle'])
    ab(['wait', '1500'])
    return { ok: true }
  }

  // navigate: 保留 SPA 登录态
  if (step.navigate !== undefined) {
    ab(['navigate', baseUrl + step.navigate])
    ab(['wait', '--load', 'networkidle'])
    ab(['wait', '1500'])
    return { ok: true }
  }

  // fill: 语义定位输入
  if (step.fill) {
    const { value, ...locators } = step.fill
    const loc = buildLocator(locators)
    const r = ab(['find', ...loc, 'fill', String(value)])
    if (r.status !== 0) return { ok: false, error: `fill 失败: ${r.stderr || loc.join(' ')}` }
    return { ok: true }
  }

  // type: 追加输入（不清空）
  if (step.type) {
    const { value, ...locators } = step.type
    const loc = buildLocator(locators)
    const r = ab(['find', ...loc, 'type', String(value)])
    if (r.status !== 0) return { ok: false, error: `type 失败: ${r.stderr || loc.join(' ')}` }
    return { ok: true }
  }

  // click: 语义定位点击
  if (step.click) {
    const loc = buildLocator(step.click)
    // 优先用 find + 语义定位
    const strategies = [
      () => ab(['find', 'role', 'button', 'click', '--name', step.click.text || step.click]),
      () => ab(['find', 'role', 'link', 'click', '--name', step.click.text || step.click]),
      () => ab(['find', 'text', step.click.text || step.click, 'click']),
    ]
    // 如果有 role 就直接用
    if (step.click.role) {
      const r = ab(['find', 'role', step.click.role, 'click', '--name', step.click.name || step.click.text])
      if (r.status !== 0) return { ok: false, error: `click 失败: ${r.stderr || JSON.stringify(step.click)}` }
      return { ok: true }
    }
    // 没指定 role，逐个尝试
    if (step.click.text) {
      for (const fn of strategies) {
        const r = fn()
        if (r.status === 0) return { ok: true }
      }
      return { ok: false, error: `click 失败: 找不到「${step.click.text}」` }
    }
    // 纯字符串简写
    if (typeof step.click === 'string' && step.click !== '[object Object]') {
      const label = step.click
      for (const fn of [
        () => ab(['find', 'role', 'button', 'click', '--name', label]),
        () => ab(['find', 'role', 'link', 'click', '--name', label]),
        () => ab(['find', 'text', label, 'click']),
      ]) {
        const r = fn()
        if (r.status === 0) return { ok: true }
      }
      return { ok: false, error: `click 失败: 找不到「${label}」` }
    }
    return { ok: false, error: `click 参数无效` }
  }

  // select: 下拉选择
  if (step.select) {
    const loc = buildLocator(step.select.locator || {})
    const r = ab(['find', ...loc, 'select', step.select.value])
    if (r.status !== 0) return { ok: false, error: `select 失败: ${r.stderr}` }
    return { ok: true }
  }

  // wait: 等待
  if (step.wait !== undefined) {
    if (typeof step.wait === 'number') {
      ab(['wait', String(step.wait)])
      return { ok: true }
    }
    if (step.wait.text) {
      const r = ab(['wait', '--text', step.wait.text])
      if (r.status !== 0) return { ok: false, error: `等待文本「${step.wait.text}」超时` }
      return { ok: true }
    }
    if (step.wait.url) {
      ab(['wait', '--url', step.wait.url])
      return { ok: true }
    }
    if (step.wait.networkidle) {
      ab(['wait', '--load', 'networkidle'])
      return { ok: true }
    }
    ab(['wait', '1000'])
    return { ok: true }
  }

  // assert: 断言页面包含某文本
  if (step.assert) {
    const text = typeof step.assert === 'string' ? step.assert : step.assert.text
    const snap = ab(['snapshot'])
    if (!snap.stdout.includes(text)) {
      return { ok: false, error: `断言失败：页面中未找到「${text}」` }
    }
    return { ok: true }
  }

  // assertNot: 断言页面不包含某文本
  if (step.assertNot) {
    const text = typeof step.assertNot === 'string' ? step.assertNot : step.assertNot.text
    const snap = ab(['snapshot'])
    if (snap.stdout.includes(text)) {
      return { ok: false, error: `断言失败：页面中出现了不该出现的「${text}」` }
    }
    return { ok: true }
  }

  // checkErrors: 检查 JS 错误
  if (step.checkErrors) {
    const r = ab(['errors'])
    if (r.stdout && r.stdout.trim() && !r.stdout.includes('✓') && !r.stdout.includes('No errors')) {
      const lines = r.stdout.split('\n').filter(l => l.trim())
      if (lines.length > 0) {
        return { ok: false, error: `Console 错误：${lines.join('; ')}` }
      }
    }
    return { ok: true }
  }

  // screenshot: 截图
  if (step.screenshot !== undefined) {
    ctx.screenshotIdx = (ctx.screenshotIdx || 0) + 1
    const filename = `${ctx.caseId}-${ctx.screenshotIdx}.png`
    const dir = join(REPORT_DIR, 'screenshots')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    ab(['screenshot', join(dir, filename)])
    ctx.screenshots.push(`screenshots/${filename}`)
    return { ok: true }
  }

  // press: 按键
  if (step.press) {
    ab(['press', step.press])
    return { ok: true }
  }

  // scroll: 滚动
  if (step.scroll) {
    const dir = typeof step.scroll === 'string' ? step.scroll : (step.scroll.direction || 'down')
    const px = (typeof step.scroll === 'object' ? step.scroll.distance : null) || '500'
    ab(['scroll', dir, String(px)])
    return { ok: true }
  }

  // eval: 执行 JS
  if (step.eval) {
    ab(['eval', step.eval])
    return { ok: true }
  }

  return { ok: false, error: `未知步骤: ${JSON.stringify(step).slice(0, 100)}` }
}

/**
 * 将 { role, text, label, placeholder, testid, name } 转为 find 子参数
 */
function buildLocator(loc) {
  if (loc.role) return loc.name ? ['role', loc.role] : ['role', loc.role]
  if (loc.text) return ['text', loc.text]
  if (loc.label) return ['label', loc.label]
  if (loc.placeholder) return ['placeholder', loc.placeholder]
  if (loc.testid) return ['testid', loc.testid]
  return []
}

// ── 用例执行 ──

function runCase(c, baseUrl, suiteName) {
  const ctx = {
    baseUrl,
    opened: false,
    caseId: c.id || c.name.replace(/\s+/g, '-'),
    screenshots: [],
    screenshotIdx: 0,
  }
  const stepResults = []
  let failed = false
  let error = null

  for (const step of (c.steps || [])) {
    const r = execStep(step, ctx)
    stepResults.push({
      action: Object.keys(step)[0],
      ok: r.ok,
      error: r.error || undefined,
    })
    if (!r.ok) {
      failed = true
      error = r.error
      // 失败时截一张图
      ctx.screenshotIdx++
      const dir = join(REPORT_DIR, 'screenshots')
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      const f = `${ctx.caseId}-FAIL.png`
      ab(['screenshot', join(dir, f)])
      ctx.screenshots.push(`screenshots/${f}`)
      break
    }
  }

  return {
    id: ctx.caseId,
    name: c.name,
    priority: c.priority || 'P1',
    module: c.module || suiteName,
    status: failed ? 'fail' : 'pass',
    error: error,
    screenshots: ctx.screenshots,
    given: c.given || '',
    when: c.when || [],
    then: c.then || '',
    stepResults,
  }
}

// ── 报告生成 ──

function generateReport(results, meta) {
  const passed = results.filter(r => r.status === 'pass').length
  const failed = results.filter(r => r.status === 'fail').length
  const total = results.length
  const passRate = total > 0 ? Math.round((passed / total) * 100) : 0

  const rows = results.map(r => {
    const statusColor = r.status === 'pass' ? '#16a34a' : '#dc2626'
    const statusBg = r.status === 'pass' ? '#dcfce7' : '#fee2e2'
    const screenshots = (r.screenshots || []).map(s =>
      `<img src="${s}" style="max-width:200px;border-radius:6px;border:1px solid #e5e7eb;cursor:pointer" onclick="window.open('${s}')" />`
    ).join(' ')

    const steps = (r.stepResults || []).map((s, i) =>
      `<span style="color:${s.ok ? '#16a34a' : '#dc2626'}">${s.ok ? '✓' : '✗'} ${s.action}</span>`
    ).join(' &nbsp; ')

    return `<tr>
      <td><span style="background:${statusBg};color:${statusColor};padding:2px 8px;border-radius:4px;font-size:12px;font-weight:600">${r.status.toUpperCase()}</span></td>
      <td><span style="background:#f3f4f6;padding:2px 6px;border-radius:4px;font-size:12px;font-weight:600">${r.priority}</span></td>
      <td style="font-size:12px;color:#6b7280">${r.module}</td>
      <td style="font-weight:500">${r.name}</td>
      <td style="font-size:12px">${steps}</td>
      <td style="font-size:12px">${screenshots || '—'}</td>
      <td style="font-size:12px;color:${statusColor}">${r.error || '—'}</td>
    </tr>`
  }).join('\n')

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${meta.title}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, 'Segoe UI', Roboto, sans-serif; background: #fafafa; color: #1f2937; padding: 32px; }
  h1 { font-size: 24px; margin-bottom: 4px; }
  .subtitle { color: #6b7280; font-size: 14px; margin-bottom: 24px; }
  .summary { display: flex; gap: 16px; margin-bottom: 24px; }
  .card { background: white; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px 24px; min-width: 120px; text-align: center; }
  .card .num { font-size: 28px; font-weight: 700; }
  .card .label { font-size: 12px; color: #6b7280; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; background: white; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; }
  th { background: #f9fafb; padding: 12px 16px; text-align: left; font-size: 12px; font-weight: 600; color: #6b7280; text-transform: uppercase; border-bottom: 1px solid #e5e7eb; }
  td { padding: 12px 16px; border-bottom: 1px solid #f3f4f6; vertical-align: top; }
  tr:hover { background: #f9fafb; }
</style>
</head>
<body>
<h1>${meta.title}</h1>
<div class="subtitle">${meta.subtitle} · ${new Date().toLocaleString('zh-CN')}</div>
<div class="summary">
  <div class="card"><div class="num" style="color:#6b7280">${total}</div><div class="label">用例总数</div></div>
  <div class="card"><div class="num" style="color:#16a34a">${passed}</div><div class="label">通过</div></div>
  <div class="card"><div class="num" style="color:#dc2626">${failed}</div><div class="label">失败</div></div>
  <div class="card"><div class="num" style="color:${passRate >= 80 ? '#16a34a' : '#f59e0b'}">${passRate}%</div><div class="label">通过率</div></div>
</div>
<table>
<thead>
<tr>
  <th>状态</th><th>优先级</th><th>模块</th><th>用例</th><th>步骤</th><th>截图</th><th>错误信息</th>
</tr>
</thead>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>`

  const reportPath = join(REPORT_DIR, 'report.html')
  writeFileSync(reportPath, html)

  // 同时写 JSON 结果
  writeFileSync(join(REPORT_DIR, 'result.json'), JSON.stringify({
    meta: { ...meta, date: new Date().toISOString() },
    summary: { total, passed, failed, passRate },
    results,
  }, null, 2))

  return { reportPath, total, passed, failed, passRate }
}

// ── 主流程 ──

async function main() {
  // 解析参数
  const args = process.argv.slice(2)
  const headed = args.includes('--headed')
  const baseUrlIdx = args.indexOf('--baseUrl')
  const fixedBaseUrl = baseUrlIdx >= 0 ? args[baseUrlIdx + 1] : null
  const targetArg = args.find(a => !a.startsWith('--') && a !== (fixedBaseUrl && args[baseUrlIdx + 1]))

  console.log('\n🧪 agent-browser 冒烟测试\n')

  // 检查 agent-browser
  const checkRes = ab(['--version'])
  if (checkRes.status !== 0) {
    console.error('✗ agent-browser 不可用，请先 npm install -g agent-browser')
    process.exit(1)
  }

  // 收集用例文件
  const files = collectYamls(targetArg)
  if (files.length === 0) {
    console.error('✗ 没有找到 .yaml 用例文件')
    console.error('  用法: node run.mjs [cases/ | cases/xxx.yaml] [--headed] [--baseUrl URL]')
    process.exit(1)
  }

  // 加载所有用例
  const allCases = []
  let suiteName = '冒烟测试'
  let suiteDesc = ''
  for (const f of files) {
    const doc = yaml.load(readFileSync(f, 'utf8'))
    if (doc.suite) suiteName = doc.suite
    if (doc.description) suiteDesc = doc.description
    const cases = (doc.cases || []).map((c, i) => ({
      ...c,
      id: c.id || `${basename(f, '.yaml')}-${i}`,
    }))
    allCases.push(...cases)
  }

  console.log(`  用例: ${files.length} 个文件, ${allCases.length} 条用例`)
  const p0 = allCases.filter(c => c.priority === 'P0').length
  console.log(`  P0: ${p0}  P1: ${allCases.length - p0}`)

  // 问 URL
  let baseUrl = fixedBaseUrl
  if (!baseUrl) {
    const needsAsk = allCases.some(c => (c.steps || []).some(s => s.open || s.navigate))
    // 检查是否有 __ASK__ 标记
    const hasAsk = files.some(f => {
      const content = readFileSync(f, 'utf8')
      return content.includes('__ASK__')
    })
    if (needsAsk || hasAsk) {
      baseUrl = await ask('\n被测地址 (如 https://app.example.com): ')
      if (!baseUrl) {
        console.error('✗ 必须提供被测地址')
        process.exit(1)
      }
    }
  }
  if (baseUrl && baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1)

  // 选择执行范围
  let selected = allCases
  if (allCases.length > 3) {
    console.log('\n  1. 全部用例')
    console.log('  2. 仅 P0（冒烟）')
    console.log('  3. 自选')
    const choice = await ask('\n选择 (回车=1): ')
    if (choice === '2') selected = allCases.filter(c => c.priority === 'P0')
    else if (choice === '3') {
      allCases.forEach((c, i) => console.log(`  ${i + 1}. [${c.priority}] ${c.name}`))
      const nums = await ask('输入编号 (逗号分隔): ')
      const indices = nums.split(',').map(n => parseInt(n.trim()) - 1).filter(n => n >= 0)
      selected = indices.map(i => allCases[i]).filter(Boolean)
    }
  }

  console.log(`\n🚀 执行 ${selected.length} 条用例...\n`)

  // 清理报告目录
  if (existsSync(REPORT_DIR)) rmSync(REPORT_DIR, { recursive: true })
  mkdirSync(join(REPORT_DIR, 'screenshots'), { recursive: true })

  // 关闭可能残留的浏览器
  ab(['close', '--all'])
  spawnSync('sleep', ['1'])

  // 执行
  const results = []
  const sharedCtx = { opened: false }
  for (const c of selected) {
    process.stdout.write(`  [${c.priority}] ${c.name} ... `)
    const ctx = {
      baseUrl: baseUrl || '',
      opened: sharedCtx.opened,
      caseId: c.id,
      screenshots: [],
      screenshotIdx: 0,
    }
    const result = runCase(c, baseUrl || '', suiteName)
    // 共享浏览器状态（首条用例登录后，后续用例复用 session）
    sharedCtx.opened = true
    results.push(result)
    console.log(result.status === 'pass' ? '✓' : `✗ ${result.error || ''}`)
  }

  // 关闭浏览器
  ab(['close'])

  // 生成报告
  const { reportPath, total, passed, failed, passRate } = generateReport(results, {
    title: suiteName,
    subtitle: `${suiteDesc || ''} · ${baseUrl || '(无固定地址)'}`.trim(),
  })

  console.log(`\n📊 结果: ${passed}/${total} 通过, ${failed} 失败, 通过率 ${passRate}%`)
  console.log(`📄 报告: ${reportPath}`)

  // 自动打开
  if (process.platform === 'darwin') {
    spawnSync('open', [reportPath], { stdio: 'ignore' })
  }

  process.exit(failed > 0 ? 1 : 0)
}

main().catch(e => {
  console.error('执行失败:', e.message)
  try { ab(['close', '--all']) } catch {}
  process.exit(1)
})
