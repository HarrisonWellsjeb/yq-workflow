#!/usr/bin/env node

// src/scripts/getBranchMeta.ts
import { readFileSync, existsSync as existsSync2 } from "node:fs";
import { resolve as resolve2 } from "node:path";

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

// src/scripts/getBranchMeta.ts
var workflowRoot = resolveWorkflowRoot();
var parseArgs = (argv, booleans = []) => {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      if (booleans.includes(key)) {
        args[key] = true;
      } else {
        args[key] = argv[i + 1];
        i++;
      }
    }
  }
  return args;
};
var tbId = parseArgs(process.argv.slice(2))["tb-id"];
if (!tbId) {
  console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A--tb-id <shortId>");
  console.error("\u7528\u6CD5: node getBranchMeta.js --tb-id <shortId>");
  console.error("\u793A\u4F8B: node getBranchMeta.js --tb-id LTNQ-19978");
  process.exit(1);
}
var branchMetaPath = resolve2(workflowRoot, tbId, "branch.json");
if (!existsSync2(branchMetaPath)) {
  console.error(
    `\u5206\u652F\u5143\u4FE1\u606F\u4E0D\u5B58\u5728\uFF1A${branchMetaPath}\uFF08\u8BF7\u5148\u8D70 /start + createBranch \u843D\u76D8 branch.json\uFF09`
  );
  process.exit(1);
}
var meta = JSON.parse(readFileSync(branchMetaPath, "utf8"));
console.log(JSON.stringify(meta));
