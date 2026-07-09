#!/usr/bin/env node
/**
 * 更新缺陷原因字段（CLI 入口）。
 * 用法: node updateDefectReason.js --tb-id <短编号>
 */
import { writeDefectReason } from '../utils/updateDefectReason'

const argv = process.argv.slice(2)
const tbIdIdx = argv.indexOf('--tb-id')
const tbId = tbIdIdx >= 0 ? argv[tbIdIdx + 1] : undefined

writeDefectReason(tbId!)
  .then((out) => {
    if (out.skipped) {
      console.error(out.reason)
      process.exit(0)
    }
    console.log(JSON.stringify(out.res))
  })
  .catch((err: Error) => {
    console.error(`错误：${err.message}`)
    process.exit(1)
  })
