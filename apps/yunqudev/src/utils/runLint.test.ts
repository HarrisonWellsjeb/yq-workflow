import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { runLint } from './runLint'

/** 创建临时项目根目录,返回路径。 */
function tmpRoot(): string {
  return mkdtempSync(join(tmpdir(), 'runlint-'))
}

/** 本机 make 是否可用(有些 macOS 无 CLT 时 make 是失效的 xcrun shim)。 */
const makeAvailable = spawnSync('make', ['--version'], { encoding: 'utf8' }).status === 0

test('无 Makefile → ran:false, reason:no-makefile', () => {
  const root = tmpRoot()
  const r = runLint(root)
  assert.equal(r.ran, false)
  assert.equal(r.reason, 'no-makefile')
  rmSync(root, { recursive: true })
})

test(
  '有 Makefile 无 lint target → ran:false, reason:no-lint-target',
  { skip: !makeAvailable },
  () => {
    const root = tmpRoot()
    writeFileSync(join(root, 'Makefile'), 'all:\n\techo hi\n')
    const r = runLint(root)
    assert.equal(r.ran, false)
    assert.equal(r.reason, 'no-lint-target')
    rmSync(root, { recursive: true })
  },
)

test('有 Makefile 有 lint target 且通过 → ran:true, passed:true', { skip: !makeAvailable }, () => {
  const root = tmpRoot()
  // lint target 用 true(退出 0)
  writeFileSync(join(root, 'Makefile'), 'lint:\n\ttrue\n')
  const r = runLint(root)
  assert.equal(r.ran, true)
  assert.equal(r.passed, true)
  rmSync(root, { recursive: true })
})

test(
  '有 Makefile 有 lint target 且失败 → ran:true, passed:false, code 非 0',
  { skip: !makeAvailable },
  () => {
    const root = tmpRoot()
    // lint target 用 false(退出 1)
    writeFileSync(join(root, 'Makefile'), 'lint:\n\tfalse\n')
    const r = runLint(root)
    assert.equal(r.ran, true)
    assert.equal(r.passed, false)
    assert.notEqual(r.code, 0)
    assert.ok(r.code !== undefined)
    rmSync(root, { recursive: true })
  },
)
