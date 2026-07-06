#!/usr/bin/env node

// src/scripts/createCommit.ts
import { readFileSync, existsSync as existsSync2 } from "node:fs";
import { resolve as resolve2 } from "node:path";
import { spawnSync } from "node:child_process";

// src/utils/projectRoot.ts
import { existsSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
function resolveProjectRoot(start = process.cwd()) {
  let dir = resolve(start);
  for (; ; ) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}
function resolveWorkflowRoot(start = process.cwd()) {
  return join(resolveProjectRoot(start), ".yunqudev", "workflow");
}

// src/scripts/createCommit.ts
var workflowRoot = resolveWorkflowRoot();
var parseArgs = (argv, booleans = [], arrays = []) => {
  const args2 = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      if (booleans.includes(key)) {
        args2[key] = true;
      } else if (arrays.includes(key)) {
        const cur = args2[key];
        const arr = Array.isArray(cur) ? cur : [];
        arr.push(argv[i + 1]);
        args2[key] = arr;
        i++;
      } else {
        args2[key] = argv[i + 1];
        i++;
      }
    }
  }
  return args2;
};
var TYPE_MAP = {
  dev: { emoji: "\u2728", commitType: "feature" },
  fix: { emoji: "\u{1F41B}", commitType: "fix" }
};
var git = (args2) => spawnSync("git", args2, { stdio: "inherit" });
var args = parseArgs(process.argv.slice(2), ["dry-run"], ["footer"]);
if (!args["subject"]) {
  console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1Asubject\uFF08\u7531 commit skill \u6839\u636E diff \u751F\u6210\uFF09");
  console.error(
    "\u7528\u6CD5: node createCommit.js --subject <\u7B80\u8FF0> --tb-id <shortId> [--body <\u8BE6\u7EC6\u63CF\u8FF0>] [--footer <\u989D\u5916\u9875\u811A>]... [--dry-run]"
  );
  console.error(
    '\u793A\u4F8B: node createCommit.js --subject "\u4EA7\u54C1\u6388\u6743\u9875\u9762\u4F18\u5316" --tb-id LTNQ-19978 --body "\u65B0\u589E SecretKeyModal..." --footer "REVIEWED-BY: \u5F20\u4E09"'
  );
  process.exit(1);
}
if (!args["tb-id"]) {
  console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A--tb-id <shortId>\uFF08\u4EFB\u52A1\u77ED\u7F16\u53F7\uFF0C\u5168\u7A0B\u4EE5\u6B64\u951A\u5B9A ticket/type/TB-LINK\uFF09");
  console.error(
    "\u7528\u6CD5: node createCommit.js --subject <\u7B80\u8FF0> --tb-id <shortId> [--body <\u8BE6\u7EC6\u63CF\u8FF0>] [--footer <\u989D\u5916\u9875\u811A>]... [--dry-run]"
  );
  console.error('\u793A\u4F8B: node createCommit.js --subject "\u4EA7\u54C1\u6388\u6743\u9875\u9762\u4F18\u5316" --tb-id LTNQ-19978');
  process.exit(1);
}
var dryRun = args["dry-run"] === true;
var ticket = args["tb-id"];
var branchMetaPath = resolve2(workflowRoot, ticket, "branch.json");
if (!existsSync2(branchMetaPath)) {
  console.error(
    `\u5206\u652F\u5143\u4FE1\u606F\u4E0D\u5B58\u5728\uFF1A${branchMetaPath}\uFF08\u8BF7\u5148\u8D70 /start + createBranch \u843D\u76D8 branch.json\uFF09`
  );
  process.exit(1);
}
var branchMeta = JSON.parse(readFileSync(branchMetaPath, "utf8"));
var mapping = TYPE_MAP[branchMeta.type];
if (!mapping) {
  console.error(`\u672A\u77E5\u7684\u5206\u652F type\uFF1A${branchMeta.type}\uFF08branch.json\uFF09\uFF0CTYPE_MAP \u65E0\u6B64\u6620\u5C04`);
  process.exit(1);
}
var rawFooter = args["footer"];
var footers = [...Array.isArray(rawFooter) ? rawFooter.map(String) : []];
var taskPath = resolve2(workflowRoot, ticket, "task.json");
if (existsSync2(taskPath)) {
  try {
    const task = JSON.parse(readFileSync(taskPath, "utf8"));
    if (task.link) footers.push(`TB-LINK: ${task.link}`);
  } catch (err) {
    console.error(`\u8BFB\u53D6 ${taskPath} \u5931\u8D25\uFF0Cfooter \u5C06\u4E0D\u542B TB-LINK\uFF1A${err.message}`);
  }
} else {
  console.error(`\u4EFB\u52A1\u6570\u636E\u4E0D\u5B58\u5728\uFF1A${taskPath}\uFF08footer \u5C06\u4E0D\u542B TB-LINK\uFF09`);
}
var footer = footers.join("\n");
var subject = `${mapping.emoji} ${mapping.commitType}: ${ticket} ${args["subject"]}`;
var message = [subject, args["body"] ?? "", footer].filter(Boolean).join("\n\n");
console.error("=== commit-msg ===");
console.error(message);
console.error("==================");
if (dryRun) {
  console.error("\uFF08--dry-run\uFF0C\u672A\u6267\u884C git \u64CD\u4F5C\uFF09");
  process.exit(0);
}
var staged = spawnSync("git", ["diff", "--cached", "--name-only"], {
  encoding: "utf8"
}).stdout.trim();
if (!staged) {
  console.error("\u6CA1\u6709\u5DF2\u6682\u5B58\u7684\u6539\u52A8\uFF1A\u8BF7\u5728\u8C03\u7528\u672C CLI \u524D\u7528 git add \u6682\u5B58\u672C\u6B21\u4EFB\u52A1\u76F8\u5173\u6587\u4EF6");
  console.error("\u672C CLI \u53EA\u63D0\u4EA4\u5DF2\u6682\u5B58\u5185\u5BB9\uFF0C\u4E0D\u6267\u884C git add");
  process.exit(1);
}
console.error("=== \u672C\u6B21\u63D0\u4EA4\uFF08\u5DF2\u6682\u5B58\uFF09===");
console.error(staged);
console.error("===========================");
var run = (label, gitArgs) => {
  const r = git(gitArgs);
  if (r.status !== 0) {
    console.error(`${label} \u5931\u8D25\uFF08git exit ${r.status}\uFF09`);
    process.exit(1);
  }
};
run("git commit", ["commit", "-m", message]);
console.error("\u5DF2\u63D0\u4EA4");
