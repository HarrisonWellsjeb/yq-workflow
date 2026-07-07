import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRtfValueToken, articleHtmlToMarkdown } from './rtfToMarkdown.js'

// LTNQ-20099 真实片段（rtfValueToken.html 里的 <article>，&nbsp; 已保留）
const ARTICLE_HTML =
  '<article class="4ever-article">' +
  '<p style="text-align:left"><span data-type="text">缺陷原因：</span></p>' +
  '<p style="text-align:left"><span data-type="text">后端存储字段为&nbsp;is_nullable&nbsp;含义是&nbsp;是否可以为空&nbsp;与&nbsp;是否非空&nbsp;含义相反&nbsp;</span></p>' +
  '<p style="text-align:left"><span data-type="text"></span>' +
  '<img style="width:584px" src="https://teambition-file.oss-cn-zhangjiakou.aliyuncs.com/rich-text-attachment/2026/06/24/62bf0263122807e7f4cfd05e/b6930431-d2c8-495f-abd8-c5ecb6555bc6/1782285896459.png">' +
  '<span data-type="text"></span></p>' +
  '<p style="text-align:left"><span data-type="text"></span></p>' +
  '<p style="text-align:left"><span data-type="text">修复方案：</span></p>' +
  '<p style="text-align:left"><span data-type="text">需要在展示时倒置&nbsp;bool&nbsp;以满足&nbsp;是否非空展示&nbsp;需要前端介入</span></p>' +
  '</article>'

const IMG_PATH =
  '/rich-text-attachment/2026/06/24/62bf0263122807e7f4cfd05e/b6930431-d2c8-495f-abd8-c5ecb6555bc6/1782285896459.png'
const SIGNED_URL =
  'https://teambition-file.oss-cn-zhangjiakou.aliyuncs.com/rich-text-attachment/x/y/1782285896459.png?OSSAccessKeyId=k&Signature=s'

test('parseRtfValueToken：字符串 token 解出 html + attachments 对象', () => {
  const token = JSON.stringify({
    html: '<article></article>',
    attachments: { [IMG_PATH]: SIGNED_URL },
  })
  const parsed = parseRtfValueToken(token)!
  assert.equal(parsed.html, '<article></article>')
  assert.deepEqual(parsed.attachments, { [IMG_PATH]: SIGNED_URL })
})

test('parseRtfValueToken：attachments 为 JSON 字符串也能解出', () => {
  const token = JSON.stringify({
    html: '<article></article>',
    attachments: JSON.stringify({ [IMG_PATH]: SIGNED_URL }),
  })
  const parsed = parseRtfValueToken(token)!
  assert.deepEqual(parsed.attachments, { [IMG_PATH]: SIGNED_URL })
})

test('parseRtfValueToken：空/非法返回 null', () => {
  assert.equal(parseRtfValueToken(null as unknown as string), null)
  assert.equal(parseRtfValueToken(''), null)
  assert.equal(parseRtfValueToken('not json'), null)
})

test('articleHtmlToMarkdown：文本段落正确解析', () => {
  const { markdown } = articleHtmlToMarkdown(ARTICLE_HTML, { [IMG_PATH]: SIGNED_URL })
  assert.ok(markdown.includes('缺陷原因：'))
  assert.ok(markdown.includes('修复方案：'))
  assert.ok(markdown.includes('nullable'), '代码标识符应保留（turndown 可能转义下划线）')
  assert.ok(markdown.includes('需要在展示时倒置'))
})

test('articleHtmlToMarkdown：nbsp 归一化为普通空格', () => {
  const { markdown } = articleHtmlToMarkdown(ARTICLE_HTML, { [IMG_PATH]: SIGNED_URL })
  assert.equal(markdown.includes(String.fromCharCode(0xa0)), false, '不应残留非断空格')
  assert.ok(markdown.includes('后端存储字段为 is'), 'nbsp 已归一化为普通空格')
})

test('articleHtmlToMarkdown：图片映射为本地路径并收集下载项', () => {
  const { markdown, images } = articleHtmlToMarkdown(ARTICLE_HTML, { [IMG_PATH]: SIGNED_URL })
  assert.ok(markdown.includes('![](./1782285896459.png)'))
  assert.equal(images.length, 1)
  assert.equal(images[0].localName, '1782285896459.png')
  assert.equal(images[0].downloadUrl, SIGNED_URL)
})

test('articleHtmlToMarkdown：无 attachment 匹配的图片保留远程 src、不下载', () => {
  const { markdown, images } = articleHtmlToMarkdown(ARTICLE_HTML, {})
  // 远程 src 原样保留
  assert.ok(
    markdown.includes(
      '](https://teambition-file.oss-cn-zhangjiakou.aliyuncs.com/rich-text-attachment/',
    ),
  )
  assert.equal(images.length, 0)
})

test('articleHtmlToMarkdown：同名图片自动去重', () => {
  const html =
    '<article>' +
    `<img src="https://h${IMG_PATH}">` +
    `<img src="https://h2${IMG_PATH}">` +
    '</article>'
  const { images } = articleHtmlToMarkdown(html, { [IMG_PATH]: SIGNED_URL })
  // 两个相同 pathname 的图片：一个原名、一个加序号
  assert.equal(images.length, 2)
  assert.equal(images[0].localName, '1782285896459.png')
  assert.equal(images[1].localName, '1782285896459-1.png')
})

test('articleHtmlToMarkdown：空输入返回空', () => {
  assert.deepEqual(articleHtmlToMarkdown('', {}), { markdown: '', images: [] })
})

test('articleHtmlToMarkdown：剥离富文本夹带的 BOM(U+FEFF)', () => {
  const BOM = String.fromCharCode(0xfeff)
  const html = `<article><p><span>${BOM}缺陷原因</span></p></article>`
  const { markdown } = articleHtmlToMarkdown(html, {})
  assert.equal(markdown.includes(BOM), false, '不应残留 BOM')
  assert.ok(markdown.includes('缺陷原因'))
})
