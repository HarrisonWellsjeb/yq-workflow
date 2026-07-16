#!/usr/bin/env node

/**
 * fetch-testcases.mjs — 从 Teambition 测试计划拉取全部用例
 *
 * 原理：
 *   1. 用 agent-browser --profile 复用 Chrome 登录态打开 Teambition
 *   2. 在页面内用 fetch（带 session cookie）调内部 API
 *   3. 分页拉取全部用例，写入 JSON
 *
 * 用法：
 *   node fetch-testcases.mjs <testplan-url> [--profile <Profile名>]
 *
 * 示例：
 *   node fetch-testcases.mjs "https://www.teambition.com/project/xxx/testplan/yyy/group/all"
 *   node fetch-testcases.mjs "https://www.teambition.com/project/xxx/testplan/yyy/group/all" --profile "Profile 7"
 */

import { writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const ROOT = resolve(import.meta.dirname)
const OUTPUT_DIR = join(ROOT, 'fetched')

// ── 参数解析 ──

const args = process.argv.slice(2)
const urlArg = args.find(a => !a.startsWith('--'))
const profileIdx = args.indexOf('--profile')
const profile = profileIdx >= 0 ? args[profileIdx + 1] : null

if (!urlArg) {
  console.error('用法: node fetch-testcases.mjs <teambition-testplan-url> [--profile <Profile名>]')
  console.error('示例: node fetch-testcases.mjs "https://www.teambition.com/project/xxx/testplan/yyy/group/all"')
  process.exit(1)
}

// 从 URL 提取 projectId 和 testplanId
const urlMatch = urlArg.match(/\/project\/([a-f0-9]+)\/testplan\/([a-f0-9]+)/)
if (!urlMatch) {
  console.error('✗ 无法从 URL 提取 project/testplan ID')
  process.exit(1)
}
const [, projectId, testplanId] = urlMatch

// ── agent-browser 封装 ──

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

function abWithProfile(args) {
  const fullArgs = profile ? ['--profile', profile, ...args] : args
  return ab(fullArgs)
}

// ── 在浏览器页面内执行 JS ──

function evalInPage(jsCode) {
  const r = abWithProfile(['eval', jsCode])
  if (r.status !== 0) {
    throw new Error(`eval 失败: ${r.stderr || r.stdout}`)
  }
  // agent-browser eval 对字符串结果会加双引号包裹，需先解析
  let raw = r.stdout.trim()
  try {
    // 先去掉外层 JS 字符串引号（agent-browser 返回的是 JSON 字符串化后的值）
    const unquoted = JSON.parse(raw)
    if (typeof unquoted === 'string') return unquoted
    return raw
  } catch {
    return raw
  }
}

function evalJsonInPage(jsCode) {
  const raw = evalInPage(jsCode)
  return JSON.parse(raw)
}

// ── 主流程 ──

async function main() {
  console.log(`\n📥 拉取 Teambition 测试用例`)
  console.log(`   项目: ${projectId}`)
  console.log(`   计划: ${testplanId}`)
  if (profile) console.log(`   Profile: ${profile}`)

  // 1. 打开 Teambition 页面获取登录态
  console.log('\n  打开 Teambition 页面...')
  const pageUrl = `https://www.teambition.com/project/${projectId}/testplan/${testplanId}/group/all`
  const openRes = abWithProfile(['open', pageUrl])
  if (openRes.status !== 0) {
    console.error('✗ 打开页面失败，可能需要先登录 Teambition')
    console.error('  尝试: agent-browser --profile "你的Profile名" open <teambition-url>')
    process.exit(1)
  }

  // 等待 SPA 加载
  console.log('  等待页面加载...')
  spawnSync('sleep', ['5'])

  // 检查是否已登录
  const currentUrl = abWithProfile(['get', 'url']).stdout
  if (currentUrl.includes('account.teambition.com') || currentUrl.includes('login')) {
    console.error('✗ 未登录 Teambition！请在浏览器中先完成登录。')
    console.error('  或者指定正确的 Chrome profile: --profile "Profile 7"')
    abWithProfile(['close'])
    process.exit(1)
  }
  console.log('  ✓ 已登录')

  // 2. 先拿测试计划详情
  const planJs = `(async () => {
    const r = await fetch('/api/testplans/${testplanId}', { credentials: 'include' });
    const data = await r.json();
    return JSON.stringify({ name: data.name, total: data.testcaseCount?.total, undone: data.testcaseCount?.undone });
  })()`
  const planInfo = evalJsonInPage(planJs)
  console.log(`\n  📋 测试计划: ${planInfo.name}`)
  console.log(`     用例总数: ${planInfo.total}`)

  // 3. 分页拉取全部用例
  console.log('\n  📦 拉取用例...')
  const fetchJs = `(async () => {
    const all = [];
    let pageToken = '';
    for (let i = 0; i < 20; i++) {
      let url = '/testcase/api/v3/project/${projectId}/testcase/query?tql=_testplanId%20%3D%20${testplanId}&pageSize=100&needTestCaseResult=true';
      if (pageToken) url += '&pageToken=' + pageToken;
      const r = await fetch(url, { credentials: 'include' });
      if (!r.ok) return JSON.stringify({ error: 'API ' + r.status, fetched: all.length });
      const data = await r.json();
      all.push(...data.result);
      pageToken = data.nextPageToken;
      if (!pageToken) break;
    }
    // 精简数据，只保留需要的字段
    const simplified = all.map(tc => ({
      id: tc._id,
      title: tc.title,
      priority: tc.priority === 0 ? 'P0' : tc.priority === 1 ? 'P1' : 'P2',
      module: tc.commongroup?.name || tc.ancestorGroups?.[0]?.name || '未分组',
      group: tc.ancestorGroups?.[0]?.name || '',
      precondition: tc.precondition || '',
      steps: (tc.steps || []).map(s => ({ desc: s.desc, expected: s.expected })),
      status: tc.isDone ? 'done' : 'undone'
    }));
    return JSON.stringify({ total: simplified.length, cases: simplified });
  })()`

  const result = evalJsonInPage(fetchJs)
  if (result.error) {
    console.error('✗ 拉取失败:', result.error, '(已拿到', result.fetched, '条)')
    if (!result.cases) {
      abWithProfile(['close'])
      process.exit(1)
    }
  }

  console.log(`  ✓ 共拉取 ${result.total} 条用例`)

  // 统计
  const stats = { P0: 0, P1: 0, P2: 0 }
  const modules = {}
  for (const c of result.cases) {
    stats[c.priority] = (stats[c.priority] || 0) + 1
    modules[c.module] = (modules[c.module] || 0) + 1
  }
  console.log(`\n  📊 优先级: P0=${stats.P0}  P1=${stats.P1}  P2=${stats.P2}`)
  console.log(`  📂 模块数: ${Object.keys(modules).length}`)

  // 4. 写文件
  mkdirSync(OUTPUT_DIR, { recursive: true })
  const outFile = join(OUTPUT_DIR, `testcases-${testplanId}.json`)
  writeFileSync(outFile, JSON.stringify(result, null, 2))
  console.log(`\n  💾 已保存: ${outFile}`)

  // 关闭浏览器
  abWithProfile(['close'])

  console.log(`\n✅ 完成！接下来可以用这些用例生成冒烟测试 YAML。`)
  console.log(`   运行: node gen-yaml.mjs`)
}

main().catch(e => {
  console.error('执行失败:', e.message)
  try { abWithProfile(['close']) } catch {}
  process.exit(1)
})
