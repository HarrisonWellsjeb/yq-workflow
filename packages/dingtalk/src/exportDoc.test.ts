import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { submitExport, queryExportTask, downloadDoc } from './exportDoc'

beforeEach(() => {
  // mock fetch for each test
})

test('submitExport 正确发送请求并解析 taskId', async () => {
  let fetchedUrl = ''
  let fetchedBody = ''
  let fetchedHeaders: Record<string, string> = {}
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    fetchedUrl = url
    fetchedBody = init?.body as string
    fetchedHeaders = init?.headers as Record<string, string>
    return {
      ok: true,
      json: async () => ({ taskId: 'task-001' }),
    }
  }) as unknown as typeof globalThis.fetch

  const result = await submitExport('dentry-uuid-1', 'corp-tok', 'union-1')
  assert.equal(result.taskId, 'task-001')
  assert.equal(fetchedUrl, 'https://api.dingtalk.com/v2.0/doc/me/export/submit')
  assert.deepEqual(JSON.parse(fetchedBody), {
    dentryUuid: 'dentry-uuid-1',
    targetFormat: 'markdown',
    operatorId: 'union-1',
  })
  assert.equal(fetchedHeaders['x-acs-dingtalk-access-token'], 'corp-tok')
})

test('submitExport 失败时抛错', async () => {
  globalThis.fetch = (async () => ({
    ok: false,
    status: 403,
    statusText: 'Forbidden',
    text: async () => 'denied',
  })) as unknown as typeof globalThis.fetch
  await assert.rejects(submitExport('x', 'y', 'z'), /提交钉钉文档导出失败/)
})

test('queryExportTask 正确解析 status 和 downloadUrl', async () => {
  let fetchedUrl = ''
  globalThis.fetch = (async (url: string) => {
    fetchedUrl = url
    return {
      ok: true,
      json: async () => ({ status: 'success', downloadUrl: 'https://oss.test/file.md' }),
    }
  }) as unknown as typeof globalThis.fetch

  const result = await queryExportTask('task-1', 'corp-tok', 'union-1')
  assert.equal(result.status, 'success')
  assert.equal(result.downloadUrl, 'https://oss.test/file.md')
  assert.ok(fetchedUrl.includes('taskId=task-1'))
  assert.ok(fetchedUrl.includes('operatorId=union-1'))
})

test('downloadDoc 返回文本内容', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    text: async () => '# Hello\n\nWorld',
  })) as unknown as typeof globalThis.fetch

  const result = await downloadDoc('https://oss.test/file.md')
  assert.equal(result, '# Hello\n\nWorld')
})
