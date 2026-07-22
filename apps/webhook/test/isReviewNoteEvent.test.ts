import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { isReviewNoteEvent, AI_REVIEWER_ID } from '../src/webhook/isReviewNoteEvent'

const basePayload = {
  object_kind: 'note',
  object_attributes: {
    id: 30684,
    noteable_type: 'MergeRequest',
    author_id: 1,
    system: false,
    note: '代码审查报告',
  },
  merge_request: {
    iid: 1018,
    state: 'opened',
    merge_status: 'can_be_merged',
    assignee_ids: [2],
    author_id: 19,
  },
  project: { id: 45, path_with_namespace: 'g/p' },
}

test('AI_REVIEWER_ID === 1', () => {
  assert.equal(AI_REVIEWER_ID, 1)
})

test('AI 评审（author_id=1）的 MR 评论返回 true', () => {
  assert.equal(isReviewNoteEvent(basePayload), true)
})

test('assignee 的评论（author_id ∈ assignee_ids）返回 true', () => {
  assert.equal(
    isReviewNoteEvent({
      ...basePayload,
      object_attributes: { ...basePayload.object_attributes, author_id: 2 },
    }),
    true,
  )
})

test('作者自己的评论返回 false', () => {
  assert.equal(
    isReviewNoteEvent({
      ...basePayload,
      object_attributes: { ...basePayload.object_attributes, author_id: 19 },
    }),
    false,
  )
})

test('system=true 返回 false', () => {
  assert.equal(
    isReviewNoteEvent({
      ...basePayload,
      object_attributes: { ...basePayload.object_attributes, system: true },
    }),
    false,
  )
})

test('noteable_type !== MergeRequest 返回 false', () => {
  assert.equal(
    isReviewNoteEvent({
      ...basePayload,
      object_attributes: { ...basePayload.object_attributes, noteable_type: 'Issue' },
    }),
    false,
  )
})

test('object_kind !== note 返回 false', () => {
  assert.equal(
    isReviewNoteEvent({ ...basePayload, object_kind: 'merge_request' }),
    false,
  )
})

test('空 payload 返回 false', () => {
  assert.equal(isReviewNoteEvent(null), false)
  assert.equal(isReviewNoteEvent({}), false)
})

test('返回 true 时类型断言生效', () => {
  if (isReviewNoteEvent(basePayload)) {
    assert.equal(basePayload.merge_request.iid, 1018)
    assert.equal(basePayload.object_attributes.author_id, 1)
  }
})
