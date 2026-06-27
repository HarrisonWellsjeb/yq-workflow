#!/usr/bin/env node
/**
 * build — 多入口 esbuild:src/{scripts,hooks,utils} 下所有 .ts 各自打成
 * 自包含 ESM 产物,输出到 dist/ 同名子目录,内联 @yq-workflow 包与 turndown/linkedom。
 *
 * dist/ 是自包含的插件目录(scripts/hooks/utils/skills/assets/.claude-plugin/package.json),
 * clone 即用、零 install。源码(src/)与产物(dist/)完全分离。
 *
 * 静态资源(skills/assets/.claude-plugin)在构建后拷贝到 dist/,确保 dist/ 可独立分发。
 * dist/.claude-plugin/marketplace.json 的 source 为 "./"(dist 自身即插件根);
 * 源 .claude-plugin/marketplace.json 的 source 为 "./dist"(仓库级 marketplace 入口)。
 *
 * dev 改 src/ 后跑 `pnpm build` 重新生成并提交 dist/;发版前 `pnpm verify` 校验产物未过期。
 */
import { build, type BuildOptions } from 'esbuild'
import { cpSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DIST = join(ROOT, 'dist')

// 0. 清空构建产物子目录(保留运行时态 workflow/cache,防止重命名/删除源文件后残留旧 .js)
for (const sub of ['scripts', 'hooks', 'utils']) {
  rmSync(join(DIST, sub), { recursive: true, force: true })
}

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
  outfile: join(DIST, 'utils', 'rtfToMarkdown.js'),
  banner: {
    js: '// 此文件由 esbuild 从 src/utils/rtfToMarkdown.ts 打包生成(内联 turndown/linkedom)。勿手改——改 src/ 后跑 `pnpm build` 重新生成。',
  },
  logLevel: 'info',
}

await build(rtfToMarkdownOptions)

// 2. 其余多入口(scripts/hooks/utils 的 .ts,内联 @yq-workflow 包)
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
  outdir: DIST,
  logLevel: 'info',
}

await build(multiEntryOptions)

// 3. 拷贝静态资源到 dist/(使 dist/ 成为自包含插件)
cpSync(join(ROOT, 'skills'), join(DIST, 'skills'), { recursive: true })
cpSync(join(ROOT, 'assets'), join(DIST, 'assets'), { recursive: true })

// 4. 生成 dist/.claude-plugin/(plugin.json 拷贝;marketplace.json source 为 "./")
mkdirSync(join(DIST, '.claude-plugin'), { recursive: true })
cpSync(join(ROOT, '.claude-plugin', 'plugin.json'), join(DIST, '.claude-plugin', 'plugin.json'))

const distMarketplace = {
  name: 'yunqudev-marketplace',
  owner: { name: 'Harrison Wells' },
  description: 'yunqu 研发 agent 插件市场',
  plugins: [
    {
      name: 'yunqudev',
      source: './',
      description: 'yunqu 研发 agent 插件：集成 Teambition 任务管理与 GitLab MR 流程',
    },
  ],
}
writeFileSync(
  join(DIST, '.claude-plugin', 'marketplace.json'),
  JSON.stringify(distMarketplace, null, 2) + '\n',
)

// 5. 生成 dist/package.json(使 .js 被识别为 ESM)
writeFileSync(join(DIST, 'package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n')
