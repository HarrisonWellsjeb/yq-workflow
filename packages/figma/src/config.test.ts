import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { getFigmaToken, resetSecretsCache } from './config'

const ORIG_ENV = process.env.FIGMA_TOKEN
const ORIG_FILE = process.env.YQ_FIGMA_TOKEN_FILE

/** 在 dir 下写 user-token.json（figma 段由 obj 提供）。 */
function writeUserToken(dir: string, obj: unknown): string {
  mkdirSync(dir, { recursive: true })
  const f = join(dir, 'user-token.json')
  writeFileSync(f, JSON.stringify(obj), 'utf8')
  return f
}

before(() => {
  delete process.env.FIGMA_TOKEN
})

after(() => {
  if (ORIG_ENV === undefined) delete process.env.FIGMA_TOKEN
  else process.env.FIGMA_TOKEN = ORIG_ENV
  if (ORIG_FILE === undefined) delete process.env.YQ_FIGMA_TOKEN_FILE
  else process.env.YQ_FIGMA_TOKEN_FILE = ORIG_FILE
  resetSecretsCache()
})

test('env FIGMA_TOKEN 优先于 user-token.json', () => {
  delete process.env.FIGMA_TOKEN
  const tmp = mkdtempSync(join(tmpdir(), 'figma-cfg-'))
  const f = writeUserToken(tmp, { figma: { token: 'file-token' } })
  process.env.YQ_FIGMA_TOKEN_FILE = f
  process.env.FIGMA_TOKEN = 'env-token'
  resetSecretsCache()
  assert.equal(getFigmaToken(), 'env-token')
  rmSync(tmp, { recursive: true, force: true })
})

test('无 env 时从 user-token.json figma 段读 token', () => {
  delete process.env.FIGMA_TOKEN
  const tmp = mkdtempSync(join(tmpdir(), 'figma-cfg-'))
  const f = writeUserToken(tmp, { figma: { token: 'file-token-xyz' } })
  process.env.YQ_FIGMA_TOKEN_FILE = f
  resetSecretsCache()
  assert.equal(getFigmaToken(), 'file-token-xyz')
  rmSync(tmp, { recursive: true, force: true })
})

test('两者都缺失时抛错，错误信息含引导', () => {
  delete process.env.FIGMA_TOKEN
  process.env.YQ_FIGMA_TOKEN_FILE = '/nonexistent/path/no-file.json'
  resetSecretsCache()
  assert.throws(
    () => getFigmaToken(),
    /Figma.*token|FIGMA_TOKEN|user-token\.json/i,
  )
})

test('resetSecretsCache 后文件读取重生效', () => {
  delete process.env.FIGMA_TOKEN
  // 第一次：文件不存在 → 抛错
  process.env.YQ_FIGMA_TOKEN_FILE = '/nonexistent/a.json'
  resetSecretsCache()
  assert.throws(() => getFigmaToken())
  // 写入文件，但不 reset → 仍命中 null 缓存，应抛错
  const tmp = mkdtempSync(join(tmpdir(), 'figma-cfg-'))
  const f = writeUserToken(tmp, { figma: { token: 'after-reset' } })
  process.env.YQ_FIGMA_TOKEN_FILE = f
  assert.throws(() => getFigmaToken())
  // reset 后 → 读到新值
  resetSecretsCache()
  assert.equal(getFigmaToken(), 'after-reset')
  rmSync(tmp, { recursive: true, force: true })
})
