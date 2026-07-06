#!/usr/bin/env node

// src/scripts/saveMrMeta.ts
import { readFileSync, writeFileSync } from "node:fs";
import { resolve as resolve2 } from "node:path";

// src/utils/parseBranchName.ts
var parseBranchName = (branch) => {
  const m = branch.match(/^(dev|fix)-(.+)-([A-Z]{4}-\d+)$/);
  if (!m) return null;
  return { type: m[1], version: m[2], ticket: m[3] };
};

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

// src/scripts/saveMrMeta.ts
var workflowRoot = resolveWorkflowRoot();
var stdin = "";
try {
  stdin = readFileSync(0, "utf8").trim();
} catch {
  console.error(
    "\u8BFB\u53D6 stdin \u5931\u8D25\uFF1A\u8BF7\u628A createGitlabMR.js \u7684 stdout \u901A\u8FC7\u7BA1\u9053\u4F20\u5165\uFF08... | node saveMrMeta.js\uFF09"
  );
  process.exit(1);
}
if (!stdin) {
  console.error(
    "stdin \u4E3A\u7A7A\uFF1A\u8BF7\u628A createGitlabMR.js \u7684 stdout \u901A\u8FC7\u7BA1\u9053\u4F20\u5165\uFF08... | node saveMrMeta.js\uFF09"
  );
  process.exit(1);
}
var mr;
try {
  mr = JSON.parse(stdin);
} catch (err) {
  console.error(`\u89E3\u6790 MR JSON \u5931\u8D25\uFF1A${err.message}`);
  process.exit(1);
}
var parsed = parseBranchName(mr.source_branch);
if (!parsed) {
  console.error(
    `source_branch "${mr.source_branch}" \u4E0D\u7B26\u5408 {type}-{version}-{ticket} \u89C4\u8303\uFF0C\u65E0\u6CD5\u5B9A\u4F4D\u4EFB\u52A1`
  );
  process.exit(1);
}
var pick = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== void 0));
var meta = pick({
  web_url: mr.web_url,
  iid: mr.iid,
  source_branch: mr.source_branch,
  target_branch: mr.target_branch,
  title: mr.title,
  assignee: mr.assignee ? pick({
    id: mr.assignee.id,
    name: mr.assignee.name,
    username: mr.assignee.username
  }) : void 0
});
var metaPath = resolve2(workflowRoot, parsed.ticket, "mr.json");
writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n", "utf8");
console.error(`\u5DF2\u5199\u5165 MR \u5143\u4FE1\u606F\uFF1A${metaPath}`);
console.log(JSON.stringify(meta));
