#!/usr/bin/env node
/**
 * build — 一份源码，多宿主编译产物。
 *
 * scripts（宿主无关）：esbuild 多入口打包 src/scripts/*.ts（CLI 入口），内联 @yq-workflow 包
 *   与 turndown/linkedom；src/utils 纯函数经 ESM import 内联进各 bundle，无需独立产物。
 *   --target scripts：输出扁平 dist/scripts/*.js（仅 CLI，无宿主壳）。
 *   --target opencode（默认）：输出扁平 dist/opencode/scripts/*.js（与 plugin.js 同根）。
 *
 * --target opencode 额外：打包 opencode/plugin.ts → dist/opencode/plugin.js
 *   （@opencode-ai/plugin 标记 external）；拷贝顶层 skills/ → dist/opencode/.agents/skills/；
 *   生成 dist/opencode/package.json。scripts 只产一份，不再顶层/opencode 重复。
 */
import { build, type BuildOptions } from 'esbuild'
import {
  cpSync,
  readdirSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  readFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DIST = join(ROOT, 'dist')
const targetIdx = process.argv.indexOf('--target')
const target = (process.argv.find((a) => a.startsWith('--target='))?.slice(9) ??
  (targetIdx >= 0 ? process.argv[targetIdx + 1] : undefined) ??
  'opencode') as 'opencode' | 'codex' | 'scripts'

/** scripts 产物目录：--target scripts 落顶层 dist/scripts，否则落 dist/<target>/scripts（与 plugin.js 同根）。 */
const SCRIPTS_OUT = target === 'scripts' ? join(DIST, 'scripts') : join(DIST, target, 'scripts')

// 0. 清空本次 target 的产物目录（scripts 入口与 opencode 宿主产物同根，一并清理后重建）
if (target === 'opencode') {
  rmSync(join(DIST, 'opencode'), { recursive: true, force: true })
  mkdirSync(join(DIST, 'opencode'), { recursive: true })
} else {
  rmSync(SCRIPTS_OUT, { recursive: true, force: true })
}

/** 收集 src/<sub> 下的入口（排除 test 文件）。 */
const collect = (sub: string): string[] =>
  readdirSync(join(ROOT, 'src', sub))
    .filter((f) => /\.ts$/.test(f) && !f.includes('.test.'))
    .map((f) => join(ROOT, 'src', sub, f))

// 1. rtfToMarkdown 单独 bundle（内联 turndown/linkedom）
const rtfToMarkdownOptions: BuildOptions = {
  entryPoints: [join(ROOT, 'src', 'utils', 'rtfToMarkdown.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  outfile: join(SCRIPTS_OUT, 'rtfToMarkdown.js'),
  banner: { js: '// esbuild 生成(内联 turndown/linkedom)。改 src/ 后跑 pnpm build。' },
  logLevel: 'info',
}
await build(rtfToMarkdownOptions)

// 2. 多入口(scripts/*.ts CLI 入口,内联 @yq-workflow 包与 src/utils 纯函数)
// 仅收集 scripts/：utils 经 bundle 内联，且 getGitlabProjectId/parseBranchName 与
// scripts/ 同名（CLI wrapper 会 spawn scripts/ 版），扁平化若纳入 utils 会覆写冲突。
const entryPoints = collect('scripts')
const multiEntryOptions: BuildOptions = {
  entryPoints,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  outdir: SCRIPTS_OUT,
  logLevel: 'info',
}
await build(multiEntryOptions)

if (target === 'scripts') process.exit(0)

// 3. target 专属产物
if (target === 'opencode') {
  // 3a. 打包 plugin.ts → .opencode/plugins/yunqudev-plugin.js
  // （opencode 运行时从 .opencode/plugins/ 加载插件入口，仿 superpowers 结构）
  // 不标记 external：@opencode-ai/plugin 的 tool helper 极小，连带 zod 一起内联，
  // 这样插件运行时不依赖 bun install 装 @opencode-ai/plugin（git URL 插件包没有依赖安装）
  const PLUGINS_DIR = join(DIST, 'opencode', '.opencode', 'plugins')
  mkdirSync(PLUGINS_DIR, { recursive: true })
  const pluginOptions: BuildOptions = {
    entryPoints: [join(ROOT, 'opencode', 'plugin.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node18',
    outfile: join(PLUGINS_DIR, 'yunqudev-plugin.js'),
    logLevel: 'info',
  }
  await build(pluginOptions)

  // 3d. 拷贝 skill → skills/（plugin.ts 的 config hook 注册此路径到 opencode skill 发现）
  cpSync(join(ROOT, 'skills'), join(DIST, 'opencode', 'skills'), { recursive: true })

  // 3d-bis. 拷贝 assets/e2e-report/ → assets/e2e-report/（e2eRun 运行时读取报告模板）
  const assetsSrc = join(ROOT, 'assets')
  if (existsSync(assetsSrc)) {
    cpSync(assetsSrc, join(DIST, 'opencode', 'assets'), { recursive: true })
  }

  // 3e. 生成 package.json（带 version + main 入口，便于产物仓库自描述版本 + publish 打 tag）
  const srcPkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    version?: string
  }
  writeFileSync(
    join(DIST, 'opencode', 'package.json'),
    JSON.stringify(
      {
        name: 'yunqudev-plugin',
        type: 'module',
        main: '.opencode/plugins/yunqudev-plugin.js',
        version: srcPkg.version ?? '0.0.0',
      },
      null,
      2,
    ) + '\n',
  )

  // 3f. 拷贝插件仓库 README + INSTALL.md（面向终端用户/AI，随 dist 发布到 yunqudev-plugin.git）
  const readmeSrc = join(ROOT, 'dist-opencode-readme.md')
  if (existsSync(readmeSrc)) cpSync(readmeSrc, join(DIST, 'opencode', 'README.md'))
  const installSrc = join(ROOT, 'dist-opencode-install.md')
  if (existsSync(installSrc)) cpSync(installSrc, join(DIST, 'opencode', 'INSTALL.md'))
}

console.log(`✓ build complete (target=${target})`)
