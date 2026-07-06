import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STEPS_DEF, STATUS } from './progress'

test('auto 步骤集与 devFlow 子命令一一对应', () => {
  const autoSteps = STEPS_DEF.filter((s) => s.auto).map((s) => s.name)
  assert.deepEqual(autoSteps, ['获取任务详情', '切换分支', '提交代码', '创建MR留痕'])
})

test('智能步骤集由 AI 完成（非 auto）', () => {
  const smartSteps = STEPS_DEF.filter((s) => !s.auto).map((s) => s.name)
  assert.deepEqual(smartSteps, ['分析代码', '编码', '准备提交', '选择评审人'])
})

test('STATUS 枚举完整', () => {
  assert.equal(STATUS.PENDING, 'pending')
  assert.equal(STATUS.DOING, 'doing')
  assert.equal(STATUS.DONE, 'done')
  assert.equal(STATUS.FAILED, 'failed')
})
