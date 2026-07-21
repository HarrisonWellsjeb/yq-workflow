import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { renderMergeableMail } from '../src/service/mailTemplate'

const baseInput = {
  mrTitle: '列级权限配置读写按钮新增 tooltip 提示',
  mrIid: 1012,
  projectPath: 'execution-platform/frontend/web-ui',
  sourceBranch: 'dev-5.9.2-LTNQ-20414',
  targetBranch: 'release-5.9.2',
  authorName: '鲍杰',
  authorUsername: 'jie.bao',
  mrUrl: 'http://yunqutech.gitlab.com/x/-/merge_requests/1012',
  tbIds: ['LTNQ-20414'],
}

test('主题格式：MR 待合并，急急急!!!', () => {
  const { subject } = renderMergeableMail(baseInput)
  assert.equal(subject, 'MR 待合并，急急急!!!')
})

test('HTML 包含 MR 标题、可合并标签、项目、分支、作者', () => {
  const { html } = renderMergeableMail(baseInput)
  assert.match(html, /列级权限配置读写按钮新增 tooltip 提示/)
  assert.match(html, /✓ 可合并/)
  assert.match(html, /execution-platform\/frontend\/web-ui/)
  assert.match(html, /dev-5\.9\.2-LTNQ-20414/)
  assert.match(html, /release-5\.9\.2/)
  assert.match(html, /鲍杰/)
  assert.match(html, /jie\.bao/)
})

test('HTML 包含 MR 链接按钮', () => {
  const { html } = renderMergeableMail(baseInput)
  assert.match(html, /href="http:\/\/yunqutech\.gitlab\.com\/x\/-\/merge_requests\/1012"/)
  assert.match(html, /前往合并/)
})

test('标题前缀 !iid 是可点击链接，格式 !iid: 标题', () => {
  const { html } = renderMergeableMail(baseInput)
  assert.match(
    html,
    /<a href="http:\/\/yunqutech\.gitlab\.com\/x\/-\/merge_requests\/1012"[^>]*>!1012<\/a>: 列级权限配置读写按钮新增 tooltip 提示/,
  )
})

test('tbIds 非空时显示任务链接', () => {
  const { html } = renderMergeableMail(baseInput)
  assert.match(html, /LTNQ-20414/)
  assert.match(html, /teambition\.com\/task\/LTNQ-20414/)
})

test('tbIds 为空时隐藏任务行', () => {
  const { html } = renderMergeableMail({ ...baseInput, tbIds: [] })
  assert.doesNotMatch(html, /任务/)
  assert.doesNotMatch(html, /teambition\.com/)
})

test('多个 tbIds 用顿号分隔', () => {
  const { html } = renderMergeableMail({ ...baseInput, tbIds: ['LTNQ-20414', 'LTNQ-20415'] })
  assert.match(html, /LTNQ-20414<\/a>、<a/)
  assert.match(html, /LTNQ-20415/)
})

test('mrIid 支持字符串', () => {
  const { subject } = renderMergeableMail({ ...baseInput, mrIid: '1012' })
  assert.equal(subject, 'MR 待合并，急急急!!!')
})

test('mrTitle 含 HTML 标签时被转义，防止注入', () => {
  const { html } = renderMergeableMail({
    ...baseInput,
    mrTitle: '</h2><script>alert(1)</script><h2>',
  })
  assert.match(html, /&lt;\/h2&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;&lt;h2&gt;/)
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/)
})

test('authorName 含特殊字符时被转义', () => {
  const { html } = renderMergeableMail({
    ...baseInput,
    authorName: '<img src=x onerror=alert(1)>',
  })
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.doesNotMatch(html, /<img src=x onerror=/)
})

test('mrUrl 非 http/https 协议时降级为 #', () => {
  const { html } = renderMergeableMail({
    ...baseInput,
    mrUrl: 'javascript:fetch("//evil")',
  })
  assert.match(html, /href="#"/)
  assert.doesNotMatch(html, /javascript:/)
})
