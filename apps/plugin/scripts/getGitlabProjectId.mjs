#!/usr/bin/env node

// src/utils/getGitlabProjectId.ts
import { execSync } from "node:child_process";
var resolveGitlabProjectId = () => {
  const url = execSync("git remote get-url origin", { encoding: "utf8" }).trim();
  const matched = url.match(/^(?:https?:\/\/|git@)[^/:]+[/:](.+?)(?:\.git)?$/);
  if (!matched?.[1]) {
    throw new Error(`\u65E0\u6CD5\u4ECE\u8FDC\u7A0B\u5730\u5740\u89E3\u6790\u9879\u76EE\u8DEF\u5F84:${url}`);
  }
  return encodeURIComponent(matched[1]);
};

// src/scripts/getGitlabProjectId.ts
try {
  console.log(resolveGitlabProjectId());
} catch (err) {
  console.error(`\u9519\u8BEF\uFF1A${err.message}`);
  process.exit(1);
}
