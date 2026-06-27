import TurndownService from 'turndown'
import { parseHTML } from 'linkedom'

// 非断空格（&nbsp; 经 linkedom 解析后变成该字符），归一化为普通空格
const NBSP = String.fromCharCode(0xa0)

/**
 * 解析 rtfValueToken，提取富文本 html 与 attachments。
 * 兼容 attachments 为对象或 JSON 字符串两种形态（渲染接口返回对象；落盘的 metaString 多为字符串）。
 */
export interface ParsedRtfValueToken {
  html: string
  attachments: Record<string, string>
}

/**
 * 图片信息
 */
export interface ImageInfo {
  localName: string
  downloadUrl: string
}

/**
 * 转换结果
 */
export interface ArticleHtmlToMarkdownResult {
  markdown: string
  images: ImageInfo[]
}

/**
 * 解析 rtfValueToken，提取富文本 html 与 attachments。
 * 兼容 attachments 为对象或 JSON 字符串两种形态（渲染接口返回对象；落盘的 metaString 多为字符串）。
 * @param rtfValueToken 富文本 token（字符串或已解析对象）
 * @returns html 为 <article> 片段；attachments 为 { 路径key: 签名下载地址 }；非法/空返回 null
 */
export const parseRtfValueToken = (
  rtfValueToken: string | ParsedRtfValueToken | null | undefined,
): ParsedRtfValueToken | null => {
  if (!rtfValueToken) return null
  try {
    const obj =
      typeof rtfValueToken === 'string' ? JSON.parse(rtfValueToken) : rtfValueToken
    if (!obj || typeof obj !== 'object') return null

    // attachments 可能是对象，也可能是二次 JSON 编码的字符串
    let attachments = obj.attachments ?? {}
    if (typeof attachments === 'string') {
      try {
        attachments = JSON.parse(attachments)
      } catch {
        attachments = {}
      }
    }
    return { html: obj.html ?? '', attachments: attachments ?? {} }
  } catch {
    return null
  }
}

/**
 * 计算图片本地文件名（取 attachment key 的 basename），冲突时追加序号去重。
 * @param pathnameKey attachment 的路径 key（或 img src 的 pathname）
 * @param usedNames 已占用文件名集合
 * @param index 当前图片序号（用于兜底命名）
 * @returns 本地文件名
 */
const pickLocalName = (pathnameKey: string, usedNames: Set<string>, index: number): string => {
  const base = (pathnameKey.split('/').pop() || '').split('?')[0] || `image-${index + 1}`
  if (!usedNames.has(base)) {
    usedNames.add(base)
    return base
  }
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : ''
  for (let i = 1; ; i++) {
    const candidate = `${stem}-${i}${ext}`
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate)
      return candidate
    }
  }
}

/**
 * 把富文本 <article> html 转为 markdown；图片按 attachments 映射为本地 ./assets/<name>，
 * 并返回待下载图片列表（保持文档出现顺序）。无 attachment 匹配的图片保留远程 src、不下载。
 * @param articleHtml 富文本 html（<article> 片段）
 * @param attachments { 路径key: 签名下载地址 }
 * @returns markdown 内容和待下载图片列表
 */
export const articleHtmlToMarkdown = (
  articleHtml: string,
  attachments: Record<string, string> = {},
): ArticleHtmlToMarkdownResult => {
  if (!articleHtml) return { markdown: '', images: [] }

  const images: ImageInfo[] = []
  const usedNames = new Set<string>()
  const srcToLocal = new Map<string, string>()

  // 解析单张图片：src → 本地名 + 下载地址；命中即收集，未命中返回 null（保留远程 src）
  const resolveImage = (src: string | null): string | null => {
    if (!src) return null
    if (srcToLocal.has(src)) return srcToLocal.get(src)!

    let pathname = src
    try {
      pathname = new URL(src).pathname
    } catch {
      // 非 URL，原样作为 key 兜底尝试
    }
    const downloadUrl = attachments[pathname] ?? attachments[src]
    if (!downloadUrl) return null

    const localName = pickLocalName(pathname, usedNames, images.length)
    images.push({ localName, downloadUrl })
    srcToLocal.set(src, localName)
    return localName
  }

  const { document } = parseHTML(articleHtml)
  // linkedom 把 <article> 放在 document 直接子节点（不在 body 内），优先选中它
  const root =
    document.querySelector('article') || document.body || document.documentElement

  const td = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '_',
  })

  // 自定义 img 规则：命中 attachment 则输出本地路径，否则保留远程 src
  td.addRule('localImage', {
    filter: 'img',
    replacement: (_content: string, node: { getAttribute: (attr: string) => string | null }) => {
      const src = node.getAttribute('src') || ''
      const alt = node.getAttribute('alt') || ''
      if (!src) return ''
      const local = resolveImage(src)
      const target = local ? `./${local}` : src
      return `![${alt}](${target})`
    },
  })

  // 归一化：去 BOM；非断空格转普通空格；折叠 3+ 连续空行为 2 行
  let markdown = td.turndown(root).trim()
  markdown = markdown
    .replace(/﻿/g, '')
    .split(NBSP)
    .join(' ')
    .replace(/\n{3,}/g, '\n\n')

  return { markdown, images }
}
