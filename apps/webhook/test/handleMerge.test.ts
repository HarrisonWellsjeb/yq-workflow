import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import {
  handleMerge,
  extractTask,
  resolveIcon,
  resolveNodeId,
  type TeambitionApi,
} from '../src/webhook/handleMerge'

const names = { defect: '已修复未打包', task: '开发完成' }
const note = 'MR 已合并，自动流转'
const noopLog = { info() {}, warn() {}, error() {} }

/** 构造 mock teambition 接口；icon 通过 searchScenarioFieldConfig 返回的配置体现。 */
const mockTb = ({
  icon = 'bug',
  sfcId = 'sfc-1',
  projectId = 'pid-1',
  executorId = 'exec-1',
  nodes = [{ id: 'nid', name: '已修复未打包' }],
  throws,
}: {
  icon?: string
  sfcId?: string
  projectId?: string
  executorId?: string
  nodes?: Array<{ id: string; name: string }>
  throws?: string
} = {}) => {
  const calls = { update: [] as Array<{ taskId: string; payload: unknown }> }
  const teambition: TeambitionApi = {
    getTaskDetail: async () => {
      if (throws === 'detail') throw new Error('网络错误')
      return { result: [{ id: 'tid-1', taskId: 'tid-1', sfcId, projectId, executorId }] }
    },
    searchScenarioFieldConfig: async () => ({
      result: [{ _id: sfcId, name: icon === 'bug' ? '缺陷' : '任务', icon }],
    }),
    listTaskTfs: async () => nodes,
    updateTaskTfs: async (taskId, payload) => {
      calls.update.push({ taskId, payload })
      return { ok: true }
    },
  }
  return { calls, teambition }
}

const mergePayload = (title: string) => ({
  object_kind: 'merge_request',
  object_attributes: { title, iid: 1, action: 'merge', state: 'merged', merge_commit_sha: 'sha1' },
  project: { id: 42 },
})

test('extractTask 从 result 取 taskId/sfcId/projectId/executorId', () => {
  assert.deepEqual(
    extractTask({
      result: [
        { id: 't1', taskId: 't1', sfcId: 's1', projectId: 'p1', executorId: 'e1' },
      ],
    }),
    { taskId: 't1', sfcId: 's1', projectId: 'p1', executorId: 'e1' },
  )
})

test('extractTask 空/null 返回 null', () => {
  assert.equal(extractTask({ result: [] }), null)
  assert.equal(extractTask(null), null)
})

test('resolveIcon 按 sfcId 匹配 _id 得 icon', () => {
  const configs = {
    result: [
      { _id: 's1', name: '缺陷', icon: 'bug' },
      { _id: 's2', name: '任务', icon: 'task' },
    ],
  }
  assert.equal(resolveIcon('s1', configs), 'bug')
  assert.equal(resolveIcon('s2', configs), 'task')
  assert.equal(resolveIcon('sX', configs), null)
})

test('resolveNodeId 按名称匹配 id', () => {
  assert.equal(resolveNodeId([{ id: 'a', name: '已解决' }], '已解决'), 'a')
  assert.equal(resolveNodeId([{ id: 'a', name: '已解决' }], '不存在'), null)
})

test('缺陷任务流转到 已修复未打包', async () => {
  const { calls, teambition } = mockTb({ icon: 'bug' })
  const r = await handleMerge(mergePayload('[LTNQ-1] 修复'), {
    teambition,
    statusNames: names,
    tfsUpdateNote: note,
    log: noopLog,
  })
  assert.equal(r.total, 1)
  assert.equal(r.success, 1)
  assert.deepEqual(r.failed, [])
  assert.equal(calls.update[0].taskId, 'tid-1')
  assert.equal((calls.update[0].payload as { tfsName: string }).tfsName, '已修复未打包')
  assert.equal((calls.update[0].payload as { tfsUpdateNote: string }).tfsUpdateNote, note)
})

test('任务类型流转到 开发完成', async () => {
  const { calls, teambition } = mockTb({ icon: 'task', nodes: [{ id: 'n', name: '开发完成' }] })
  const r = await handleMerge(mergePayload('[LTNQ-2] 功能'), {
    teambition,
    statusNames: names,
    tfsUpdateNote: note,
    log: noopLog,
  })
  assert.equal(r.success, 1)
  assert.equal((calls.update[0].payload as { tfsName: string }).tfsName, '开发完成')
})

test('未知任务类型计入 failed', async () => {
  const { teambition } = mockTb({ icon: 'meeting' })
  const r = await handleMerge(mergePayload('[LTNQ-3] x'), {
    teambition,
    statusNames: names,
    tfsUpdateNote: note,
    log: noopLog,
  })
  assert.equal(r.success, 0)
  assert.equal(r.failed.length, 1)
  assert.match(r.failed[0].reason, /未知任务类型/)
})

test('sfcId 在配置列表中找不到计入 failed', async () => {
  const teambition: TeambitionApi = {
    getTaskDetail: async () => ({
      result: [{ id: 't', taskId: 't', sfcId: 'unknown-sfc', projectId: 'p' }],
    }),
    searchScenarioFieldConfig: async () => ({
      result: [{ _id: 'other', name: '任务', icon: 'task' }],
    }),
    listTaskTfs: async () => [{ id: 'n', name: '开发完成' }],
    updateTaskTfs: async () => ({ ok: true }),
  }
  const r = await handleMerge(mergePayload('[LTNQ-6] x'), {
    teambition,
    statusNames: names,
    tfsUpdateNote: note,
    log: noopLog,
  })
  assert.equal(r.failed.length, 1)
  assert.match(r.failed[0].reason, /未知任务类型/)
})

test('目标状态不在可用节点计入 failed 并列出可选项', async () => {
  const { teambition } = mockTb({ icon: 'bug', nodes: [{ id: 'x', name: '修复中' }] })
  const r = await handleMerge(mergePayload('[LTNQ-4] x'), {
    teambition,
    statusNames: names,
    tfsUpdateNote: note,
    log: noopLog,
  })
  assert.equal(r.failed.length, 1)
  assert.match(r.failed[0].reason, /已修复未打包/)
  assert.match(r.failed[0].reason, /修复中/)
})

test('getTaskDetail 抛错计入 failed', async () => {
  const { teambition } = mockTb({ throws: 'detail' })
  const r = await handleMerge(mergePayload('[LTNQ-5] x'), {
    teambition,
    statusNames: names,
    tfsUpdateNote: note,
    log: noopLog,
  })
  assert.equal(r.failed.length, 1)
  assert.match(r.failed[0].reason, /网络错误/)
})

test('多个编号全部处理，部分失败不影响其他', async () => {
  let n = 0
  const teambition: TeambitionApi = {
    getTaskDetail: async () => ({
      result: [{ id: 'tid', taskId: 'tid', sfcId: 's', projectId: 'p' }],
    }),
    searchScenarioFieldConfig: async () => ({ result: [{ _id: 's', icon: 'bug' }] }),
    listTaskTfs: async () => [{ id: 'nid', name: '已修复未打包' }],
    updateTaskTfs: async () => {
      n++
      if (n === 1) throw new Error('偶发失败')
      return { ok: true }
    },
  }
  const r = await handleMerge(mergePayload('[LTNQ-1] [LTNQ-2]'), {
    teambition,
    statusNames: names,
    tfsUpdateNote: note,
    log: noopLog,
  })
  assert.equal(r.total, 2)
  assert.equal(r.success, 1)
  assert.equal(r.failed.length, 1)
})

test('无编号返回 total=0', async () => {
  const { teambition } = mockTb()
  const r = await handleMerge(mergePayload('纯文本标题'), {
    teambition,
    statusNames: names,
    tfsUpdateNote: note,
    log: noopLog,
  })
  assert.equal(r.total, 0)
  assert.equal(r.success, 0)
})

test('executorId 从任务详情提取后透传给后续 API 调用', async () => {
  const observedOperators: string[] = []
  const teambition: TeambitionApi = {
    getTaskDetail: async (_ids, opId) => {
      observedOperators.push(`detail:${opId}`)
      return {
        result: [
          { id: 'tid', taskId: 'tid', sfcId: 's', projectId: 'p', executorId: 'exec-789' },
        ],
      }
    },
    searchScenarioFieldConfig: async (_pid, opId) => {
      observedOperators.push(`search:${opId}`)
      return { result: [{ _id: 's', icon: 'bug' }] }
    },
    listTaskTfs: async (_tid, opId) => {
      observedOperators.push(`list:${opId}`)
      return [{ id: 'nid', name: '已修复未打包' }]
    },
    updateTaskTfs: async (_tid, _payload, opId) => {
      observedOperators.push(`update:${opId}`)
      return { ok: true }
    },
  }
  const r = await handleMerge(mergePayload('[LTNQ-1] 测试'), {
    teambition,
    statusNames: names,
    tfsUpdateNote: note,
    log: noopLog,
  })
  assert.equal(r.success, 1)
  assert.equal(observedOperators.length, 4)
  assert.equal(observedOperators[0], 'detail:undefined', 'getTaskDetail 不带 operator')
  assert.ok(
    observedOperators.slice(1).every((o) => o === 'search:exec-789' || o === 'list:exec-789' || o === 'update:exec-789'),
    '后续调用应传递 executorId',
  )
})
