#!/usr/bin/env node
/**
 * build — 用 esbuild 把 src/server.ts（含 @yq-workflow/openapi、fastify 及其传递依赖）
 * 打成自包含 ESM 产物 dist/server.bundle.js，systemd 单文件部署，无需 node_modules。
 *
 * 产物目录 dist/ 生成 package.json（"type":"module"），使 .js 被识别为 ESM。
 *
 * banner 注入 createRequire：fastify 的传递依赖（avvio 等 CJS）在 ESM bundle 里会触发
 * Dynamic require，esbuild 的 __require helper 在纯 ESM 下报错，故显式提供 require。
 * （与 TS 无关：TS 化后运行时模型不变，此 banner 仍必要。）
 */
import { build, type BuildOptions } from 'esbuild'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DIST = join(ROOT, 'dist')

const options: BuildOptions = {
  entryPoints: [join(ROOT, 'src', 'server.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile: join(DIST, 'server.bundle.js'),
  banner: {
    js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);",
  },
  logLevel: 'info',
}

await build(options)

// 在 dist/ 生成 package.json，使 .js 产物被识别为 ESM
mkdirSync(DIST, { recursive: true })
writeFileSync(join(DIST, 'package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n')
