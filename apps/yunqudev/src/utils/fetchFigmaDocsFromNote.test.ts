import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  extractFigmaLinks,
  parseFigmaUrl,
  findFigmaUrls,
} from './fetchFigmaDocsFromNote'

test('findFigmaUrls：正则匹配 markdown 链接，不吞末尾 )', () => {
  const text = '[原型地址](https://www.figma.com/design/RaHJWT3XqbLGCC1wNGDRW8/QueryX-v5.9.2?node-id=18-700)'
  const urls = findFigmaUrls(text)
  assert.equal(urls.length, 1)
  assert.equal(
    urls[0],
    'https://www.figma.com/design/RaHJWT3XqbLGCC1wNGDRW8/QueryX-v5.9.2?node-id=18-700',
  )
})

test('findFigmaUrls：匹配裸链接（无 markdown 包裹）', () => {
  const text = '看 https://www.figma.com/design/ABC123/Title?node-id=41-2 这个'
  const urls = findFigmaUrls(text)
  assert.equal(urls.length, 1)
  assert.ok(urls[0]!.endsWith('node-id=41-2'))
})

test('findFigmaUrls：多个链接去重', () => {
  const url = 'https://www.figma.com/design/ABC/Title?node-id=1-2'
  const text = `${url} 和 ${url}`
  const urls = findFigmaUrls(text)
  assert.equal(urls.length, 1)
})

test('findFigmaUrls：不匹配非 design 路径（如 /file/）', () => {
  const text = 'https://www.figma.com/file/ABC/Title?node-id=1-2'
  assert.equal(findFigmaUrls(text).length, 0)
})

test('parseFigmaUrl：成功解析标准链接，nodeId 转 : 格式', () => {
  const r = parseFigmaUrl('https://www.figma.com/design/RaHJWT3XqbLGCC1wNGDRW8/Q?node-id=18-700')
  assert.equal(r.parseError, undefined)
  assert.equal(r.fileKey, 'RaHJWT3XqbLGCC1wNGDRW8')
  assert.equal(r.nodeId, '18:700')
})

test('parseFigmaUrl：缺 node-id 报错', () => {
  const r = parseFigmaUrl('https://www.figma.com/design/ABC/Title')
  assert.ok(r.parseError)
  assert.match(r.parseError!, /node-id/)
})

test('parseFigmaUrl：非 figma 域名报错', () => {
  const r = parseFigmaUrl('https://evil.com/design/ABC/Title?node-id=1-2')
  assert.ok(r.parseError)
  assert.match(r.parseError!, /域名/)
})

test('parseFigmaUrl：path 缺 design 段报错', () => {
  const r = parseFigmaUrl('https://www.figma.com/file/ABC/Title?node-id=1-2')
  assert.ok(r.parseError)
  assert.match(r.parseError!, /path/)
})

test('parseFigmaUrl：node-id 格式异常报错（避免吞特殊字符）', () => {
  const r = parseFigmaUrl('https://www.figma.com/design/ABC/Title?node-id=abc')
  assert.ok(r.parseError)
  assert.match(r.parseError!, /node-id/)
})

test('parseFigmaUrl：URL 格式非法报错', () => {
  const r = parseFigmaUrl('not a url')
  assert.ok(r.parseError)
  assert.match(r.parseError!, /URL/)
})

test('extractFigmaLinks：混合场景，正确分类', () => {
  const text = `
    [原型](https://www.figma.com/design/KEY1/T?node-id=18-700)
    坏链接 https://www.figma.com/design/KEY2/T?node-id=garbage
  `
  const links = extractFigmaLinks(text)
  assert.equal(links.length, 2)
  assert.equal(links[0]!.nodeId, '18:700')
  assert.equal(links[0]!.parseError, undefined)
  assert.ok(links[1]!.parseError)
})
