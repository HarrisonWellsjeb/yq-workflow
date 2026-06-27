#!/usr/bin/env node
/**
 * PreToolUse 权限放行钩子。
 *
 * 对插件自身的两类操作自动放行(不再弹窗):
 *   1. 对 workflow/ 目录下文件的增删改查(Read/Edit/Write/MultiEdit);
 *   2. 运行 scripts/ 目录下的脚本(Bash),以及在 workflow/ 内执行删除(rm)。
 *
 * 关键:从脚本自身位置(import.meta.url)推导插件根并 realpath 规范化,故意不用
 * CLAUDE_PLUGIN_ROOT env(市场分发装到 cache vs 本地源码安装,env 可能与物理位置错位)。
 * 产物落 scripts/hooks 原目录名,故 PLUGIN_ROOT = join(SCRIPT_DIR, '..') 不变。
 */
import path, { dirname } from 'node:path'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const CWD = process.cwd()

function resolvePluginRoot(): string {
  const fromScript = path.join(SCRIPT_DIR, '..')
  try {
    return realpathSync(fromScript)
  } catch {
    return path.resolve(fromScript)
  }
}

const PLUGIN_ROOT = resolvePluginRoot()
const WORKFLOW_DIR = path.join(PLUGIN_ROOT, 'workflow')
const SCRIPTS_DIR = path.join(PLUGIN_ROOT, 'scripts')

const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'Update'])

interface ToolInput {
  file_path?: string
  command?: string
}

interface HookPayload {
  tool_name?: string
  tool_input?: ToolInput
}

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => (data += chunk))
    process.stdin.on('end', () => resolve(data))
    process.stdin.on('error', () => resolve(''))
  })
}

function isUnder(abs: string, dir: string): boolean {
  const rel = path.relative(dir, abs)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function canonicalize(p: string): string {
  let dir = p
  const tail: string[] = []
  for (;;) {
    try {
      const real = realpathSync(dir)
      return tail.length ? path.join(real, ...tail) : real
    } catch {
      const parent = path.dirname(dir)
      if (parent === dir) return path.resolve(p)
      tail.unshift(path.basename(dir))
      dir = parent
    }
  }
}

function expandPluginRoot(p: string): string {
  const root = process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT
  return p.split('${CLAUDE_PLUGIN_ROOT}').join(root).split('$CLAUDE_PLUGIN_ROOT').join(root)
}

function resolveAbs(p: string): string {
  const expanded = expandPluginRoot(p)
  const abs = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(CWD, expanded)
  return canonicalize(abs)
}

function stripQuotes(tok: string): string {
  if ((tok.startsWith('"') && tok.endsWith('"')) || (tok.startsWith("'") && tok.endsWith("'"))) {
    return tok.slice(1, -1)
  }
  return tok
}

function tokenize(cmd: string): string[] {
  return cmd.trim().split(/\s+/).filter(Boolean)
}

function hasChaining(cmd: string): boolean {
  return /&&|\|\||;|\||`|\$\(|>>|>|</.test(cmd)
}

function runsPluginScript(cmd: string): boolean {
  return tokenize(cmd).some((tok) => isUnder(resolveAbs(stripQuotes(tok)), SCRIPTS_DIR))
}

function onlyDeletesUnderWorkflow(cmd: string): boolean {
  const toks = tokenize(cmd)
  const rmIdx = toks.findIndex((t) => t === 'rm')
  if (rmIdx < 0) return false
  const targets: string[] = []
  for (let i = rmIdx + 1; i < toks.length; i++) {
    const t = toks[i]
    if (t.startsWith('-')) continue
    targets.push(stripQuotes(t))
  }
  if (targets.length === 0) return false
  return targets.every((t) => isUnder(resolveAbs(t), WORKFLOW_DIR))
}

function emitAllow(): void {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: '插件内部 workflow/scripts 操作,自动放行',
      },
    }),
  )
}

async function main(): Promise<void> {
  const raw = await readStdin()
  let payload: HookPayload
  try {
    payload = JSON.parse(raw) as HookPayload
  } catch {
    return
  }

  const tool = payload.tool_name
  const input = payload.tool_input || {}

  try {
    if (tool && FILE_TOOLS.has(tool)) {
      const fp = input.file_path
      if (typeof fp === 'string' && isUnder(resolveAbs(fp), WORKFLOW_DIR)) {
        emitAllow()
      }
      return
    }

    if (tool === 'Bash') {
      const cmd = input.command
      if (typeof cmd !== 'string') return
      if (hasChaining(cmd)) return
      if (runsPluginScript(cmd) || onlyDeletesUnderWorkflow(cmd)) emitAllow()
      return
    }
  } catch {
    // 任何异常都不阻断工具调用,静默交回默认权限流程
  }
}

main()
