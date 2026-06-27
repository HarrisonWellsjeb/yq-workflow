#!/usr/bin/env node
/**
 * build — 多入口 esbuild:src/{scripts,hooks,utils} 下所有 .ts 各自打成
 * 自包含 ESM 产物,落回同名目录(scripts/*.js、hooks/*.js、utils/*.js),
 * 内联 @yq-workflow/openapi 与 turndown/linkedom,实现 clone 即用、零 install。
 *
 * 产物目录与源同名 ⇒ 所有 join(__dirname, '..') 路径推导、hooks.json、SKILL.md、
 * allow-plugin-internals 的 SCRIPTS_DIR 零改动。
 * 产物为 .js(非 .mjs):插件根 package.json 已设 "type":"module",.js 即 ESM。
 *
 * dev 改 src/ 后跑 `pnpm build` 重新生成并提交产物;发版前 `pnpm verify` 校验产物未过期。
 */
import { build, type BuildOptions } from 'esbuild'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')

/** 收集 src/<sub> 下的入口(排除 test 文件)。 */
const collect = (sub: string): string[] =>
  readdirSync(join(ROOT, 'src', sub))
    .filter((f) => /\.ts$/.test(f) && !f.includes('.test.'))
    .map((f) => join(ROOT, 'src', sub, f))

// 1. rtfToMarkdown 单独 bundle(显式 outfile,内联 turndown/linkedom)
const rtfToMarkdownOptions: BuildOptions = {
  entryPoints: [join(ROOT, 'src', 'utils', 'rtfToMarkdown.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  outfile: join(ROOT, 'utils', 'rtfToMarkdown.js'),
  banner: {
    js: '// 此文件由 esbuild 从 src/utils/rtfToMarkdown.ts 打包生成(内联 turndown/linkedom)。勿手改——改 src/ 后跑 `pnpm build` 重新生成。'
  },
  logLevel: 'info',
}

await build(rtfToMarkdownOptions)

// 2. 其余多入口(scripts/hooks/utils 的 .ts,内联 @yq-workflow/openapi)
const entryPoints = [
  ...collect('scripts'),
  ...collect('hooks'),
  ...collect('utils').filter((f) => !f.endsWith('rtfToMarkdown.ts')),
]

const multiEntryOptions: BuildOptions = {
  entryPoints,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  outbase: join(ROOT, 'src'),
  outdir: ROOT,
  logLevel: 'info',
}

await build(multiEntryOptions)
