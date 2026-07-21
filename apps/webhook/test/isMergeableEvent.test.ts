import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { isMergeableEvent } from '../src/webhook/isMergeableEvent'

const validAssignees = [
  { id: 2, name: '钟大灵', username: 'ling.zhong', email: 'ling.zhong@yunqutech.com' },
]

const mr = (attrs: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  object_kind: 'merge_request',
  object_attributes: { state: 'opened', merge_status: 'can_be_merged', ...attrs },
  assignees: validAssignees,
  ...extra,
})

test('action=update 且 merge_status=can_be_merged 返回 true', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update' })), true)
})

test('action=approved 且 merge_status=can_be_merged 返回 true', () => {
  assert.equal(isMergeableEvent(mr({ action: 'approved' })), true)
})

test('action=approval 返回 true', () => {
  assert.equal(isMergeableEvent(mr({ action: 'approval' })), true)
})

test('action=open 且 merge_status=can_be_merged 返回 true', () => {
  assert.equal(isMergeableEvent(mr({ action: 'open' })), true)
})

test('action=merge 返回 false（由合并处理器负责）', () => {
  assert.equal(isMergeableEvent(mr({ action: 'merge', state: 'merged' })), false)
})

test('action=close 返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'close', state: 'closed' })), false)
})

test('action=update 但 merge_status=unchecked 返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update', merge_status: 'unchecked' })), false)
})

test('action=update 但 merge_status=checking 返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update', merge_status: 'checking' })), false)
})

test('action=update 但 merge_status=cannot_be_merged 返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update', merge_status: 'cannot_be_merged' })), false)
})

test('state=closed 返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update', state: 'closed' })), false)
})

test('assignees 为空返回 false', () => {
  assert.equal(isMergeableEvent(mr({ action: 'update' }, { assignees: [] })), false)
})

test('object_kind 非 merge_request 返回 false', () => {
  assert.equal(isMergeableEvent({ object_kind: 'push' }), false)
})

test('空 payload 返回 false', () => {
  assert.equal(isMergeableEvent(null), false)
  assert.equal(isMergeableEvent({}), false)
})

test('返回 true 时类型断言生效，可访问字段', () => {
  const payload = mr(
    {
      action: 'update',
      iid: 1012,
      title: 'x',
      url: 'http://x',
      source_branch: 'a',
      target_branch: 'b',
      last_commit: { id: 'sha1' },
    },
    {
      project: { id: 45, name: 'web-ui', web_url: 'http://x', path_with_namespace: 'g/p' },
      user: { name: 'U', username: 'u' },
    },
  )
  if (isMergeableEvent(payload)) {
    assert.equal(payload.object_attributes.iid, 1012)
    assert.equal(payload.assignees[0].email, 'ling.zhong@yunqutech.com')
    assert.equal(payload.project.path_with_namespace, 'g/p')
  }
})
