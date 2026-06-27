#!/usr/bin/env node
/**
 * build — 用 esbuild 把 src/server.ts（含 @yq-workflow/openapi、fastify 及其传递依赖）
 * 打成自包含 ESM 产物 dist/server.bundle.mjs，systemd 单文件部署，无需 node_modules。
 *
 * banner 注入 createRequire：fastify 的传递依赖（avvio 等 CJS）在 ESM bundle 里会触发
 * Dynamic require，esbuild 的 __require helper 在纯 ESM 下报错，故显式提供 require。
 * （与 TS 无关：TS 化后运行时模型不变，此 banner 仍必要。）
 */
import { build } from 'esbuild'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')

await build({
  entryPoints: [join(ROOT, 'src', 'server.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile: join(ROOT, 'dist', 'server.bundle.mjs'),
  banner: {
    js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);",
  },
  logLevel: 'info',
})
