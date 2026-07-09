import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchOriginBranch } from './matchOriginBranch'

const REMOTE = [
  'origin/release-5.9.1',
  'origin/release-5.9.1-hzyh.7',
  'origin/release-5.10.0',
  'origin/main',
  'origin/develop',
]

test('LTS 迭代名 → best 精确匹配 release-<版本号>', () => {
  const r = matchOriginBranch('QueryX_v5.9.1_LTS', REMOTE)
  assert.equal(r.best, 'release-5.9.1')
  assert.ok(r.candidates[0] === 'release-5.9.1')
})

test('非 LTS 含版本号 → 候选含版本号子串,精确匹配 best', () => {
  const r = matchOriginBranch('Foo_v5.9.1_hzyh.7', REMOTE)
  assert.deepEqual(r.candidates, ['release-5.9.1', 'release-5.9.1-hzyh.7'])
  assert.equal(r.best, 'release-5.9.1')
})

test('版本号精确等于优先于子串匹配', () => {
  const r = matchOriginBranch('Bar_v5.10.0', REMOTE)
  assert.equal(r.best, 'release-5.10.0')
})

test('非 release- 分支不进候选(main/develop 被排除)', () => {
  const r = matchOriginBranch('Bar_v5.10.0', REMOTE)
  assert.ok(!r.candidates.includes('main'))
  assert.ok(!r.candidates.includes('develop'))
})

test('无匹配候选 → candidates 空, best undefined', () => {
  const r = matchOriginBranch('Baz_v9.9.9_LTS', REMOTE)
  assert.equal(r.best, undefined)
  assert.deepEqual(r.candidates, [])
})

test('无 xxx_v 前缀 → 版本号提取失败,返回空候选', () => {
  const r = matchOriginBranch('随便一个迭代', REMOTE)
  assert.equal(r.best, undefined)
  assert.deepEqual(r.candidates, [])
})
