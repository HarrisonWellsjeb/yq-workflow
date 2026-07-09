#!/usr/bin/env node
/**
 * 本地凭证检查（CLI 入口）：
 *   - 齐全 → 打印 ✓ 退出；
 *   - 缺失 → 以可读文本打印缺失项，引导用户登录。
 */
import { evaluateConfig } from '../utils/checkConfig'

const { missing } = evaluateConfig()
if (missing.length === 0) {
  console.log('✓ 本地凭证配置齐全')
} else {
  console.log('以下凭证尚未配置：')
  for (const f of missing) {
    console.log(`  - ${f.section}.${f.key}：${f.desc}`)
  }
}
