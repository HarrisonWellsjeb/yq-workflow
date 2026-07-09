import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

export interface LintResult {
  /** 是否实际执行了 make lint(无 Makefile / 无 lint target 时为 false) */
  ran: boolean
  /** lint 是否通过(ran=true 时有意义) */
  passed?: boolean
  /** 未执行的原因(ran=false 时有意义) */
  reason?: 'no-makefile' | 'no-lint-target'
  /** make lint 的退出码(passed=false 时有意义) */
  code?: number
}

/**
 * 检测项目根 Makefile + lint target,按需执行 make lint。
 * 三态:无 Makefile / 有 Makefile 无 lint target → 跳过;有 lint target → 执行。
 * @param projectRoot 项目根绝对路径(含 Makefile 的目录)
 * @returns 结构化结果(纯函数,除 make 执行外无副作用)
 */
export function runLint(projectRoot: string): LintResult {
  if (!existsSync(join(projectRoot, 'Makefile'))) {
    return { ran: false, reason: 'no-makefile' }
  }

  // make -n lint:dry-run 探测 target 是否可解析。退出 0 = 存在。
  const probe = spawnSync('make', ['-n', 'lint'], {
    cwd: projectRoot,
    encoding: 'utf8',
  })
  if (probe.status !== 0) {
    return { ran: false, reason: 'no-lint-target' }
  }

  // 执行 make lint,stdio 继承到终端
  const r = spawnSync('make', ['lint'], {
    cwd: projectRoot,
    stdio: 'inherit',
  })
  const code = r.status ?? 1
  return { ran: true, passed: code === 0, ...(code !== 0 ? { code } : {}) }
}
