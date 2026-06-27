import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  initProgress,
  readProgress,
  markStep,
  setBranch,
  findNextActive,
  STEPS_DEF,
  STATUS,
} from './progress'

function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'prog-test-'))
}

test('initProgress 创建 8 步全 pending 状态机', () => {
  const dir = tmpDir()
  const p = initProgress(dir, 'LTNQ-1')
  assert.equal(p.tbId, 'LTNQ-1')
  assert.equal(p.branch, '')
  assert.equal(p.steps.length, 8)
  assert.equal(p.steps[0].name, '获取任务详情')
  assert.equal(p.steps[0].auto, true)
  assert.equal(p.steps[2].name, '分析代码')
  assert.equal(p.steps[2].auto, false)
  assert.ok(p.steps.every((s) => s.status === STATUS.PENDING))
  rmSync(dir, { recursive: true })
})

test('readProgress 持久化往返', () => {
  const dir = tmpDir()
  initProgress(dir, 'LTNQ-2')
  const p = readProgress(dir, 'LTNQ-2')!
  assert.equal(p.tbId, 'LTNQ-2')
  assert.equal(readProgress(dir, 'NOPE'), null)
  rmSync(dir, { recursive: true })
})

test('markStep 更新指定步骤状态并落盘', () => {
  const dir = tmpDir()
  initProgress(dir, 'LTNQ-3')
  markStep(dir, 'LTNQ-3', '切换分支', STATUS.DONE)
  const p = readProgress(dir, 'LTNQ-3')!
  assert.equal(p.steps[1].status, STATUS.DONE)
  assert.equal(p.steps[0].status, STATUS.PENDING) // 其它步不受影响
  rmSync(dir, { recursive: true })
})

test('setBranch 记录分支名', () => {
  const dir = tmpDir()
  initProgress(dir, 'LTNQ-4')
  setBranch(dir, 'LTNQ-4', 'fix-5.9.1-LTNQ-4')
  assert.equal(readProgress(dir, 'LTNQ-4')!.branch, 'fix-5.9.1-LTNQ-4')
  rmSync(dir, { recursive: true })
})

test('findNextActive 返回第一个非 done；全 done 返回 null', () => {
  const dir = tmpDir()
  initProgress(dir, 'LTNQ-5')
  let p = readProgress(dir, 'LTNQ-5')!
  assert.equal(findNextActive(p)!.name, '获取任务详情')
  for (const s of STEPS_DEF) markStep(dir, 'LTNQ-5', s.name, STATUS.DONE)
  p = readProgress(dir, 'LTNQ-5')!
  assert.equal(findNextActive(p), null)
  rmSync(dir, { recursive: true })
})

test('markStep 对未知步骤名不报错（幂等忽略）', () => {
  const dir = tmpDir()
  initProgress(dir, 'LTNQ-6')
  const r = markStep(dir, 'LTNQ-6', '不存在的步骤', STATUS.DONE)
  assert.ok(r) // 仍返回 progress，不抛错
  rmSync(dir, { recursive: true })
})
