import esbuild from 'esbuild'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync } from 'node:fs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')

const outDir = resolve(root, 'dist', 'server')
mkdirSync(outDir, { recursive: true })

await esbuild.build({
  entryPoints: [resolve(root, 'server', 'index.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: resolve(outDir, 'index.js'),
  packages: 'external',
  sourcemap: true,
  banner: {
    js: [
      'import { createRequire } from "node:module";',
      'const require = createRequire(import.meta.url);',
    ].join('\n'),
  },
})

console.log('Server bundled to dist/server/index.js')
