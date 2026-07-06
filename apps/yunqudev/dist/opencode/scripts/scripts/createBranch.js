#!/usr/bin/env node

// src/scripts/createBranch.ts
import { readFileSync, writeFileSync, appendFileSync, existsSync as existsSync2 } from "node:fs";
import { dirname as dirname2, resolve as resolve2 } from "node:path";
import { fileURLToPath } from "node:url";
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

// src/scripts/createBranch.ts
var __dirname = dirname2(fileURLToPath(import.meta.url));
var workflowRoot = resolveWorkflowRoot();
var sprintMapPath = resolve2(__dirname, "..", "assets", "sprintId2branch.md");
var EXIT_NO_MAPPING = 2;
var parseArgs = (argv, booleans = []) => {
  const args2 = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      if (booleans.includes(key)) {
        args2[key] = true;
      } else {
        args2[key] = argv[i + 1];
        i++;
      }
    }
  }
  return args2;
};
var findOriginBranch = (sprintId) => {
  if (!existsSync2(sprintMapPath)) return void 0;
  const lines = readFileSync(sprintMapPath, "utf8").split("\n");
  for (const line of lines) {
    const parts = line.split("|");
    if (parts.length >= 3 && parts[1] === sprintId) {
      return parts[2].trim();
    }
  }
  return void 0;
};
var toBranchType = (sfcName) => sfcName === "\u7F3A\u9677" ? "fix" : "dev";
var git = (args2) => spawnSync("git", args2, { stdio: "inherit" });
var args = parseArgs(process.argv.slice(2), ["dry-run"]);
if (!args["short-id"]) {
  console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1Ashort-id");
  console.error(
    "\u7528\u6CD5: node createBranch.js --short-id <id> [--origin-branch <release-x.y.z>] [--dry-run]"
  );
  console.error("\u793A\u4F8B: node createBranch.js --short-id LTNQ-19995");
  console.error("      node createBranch.js --short-id LTNQ-19995 --origin-branch release-5.9.1");
  process.exit(1);
}
var shortId = args["short-id"];
var dryRun = args["dry-run"] === true;
var taskPath = resolve2(workflowRoot, shortId, "task.json");
if (!existsSync2(taskPath)) {
  console.error(`\u4EFB\u52A1\u6570\u636E\u4E0D\u5B58\u5728\uFF1A${taskPath}\uFF08\u8BF7\u5148 /start ${shortId} \u843D\u76D8\u4EFB\u52A1\uFF09`);
  process.exit(1);
}
var task = JSON.parse(readFileSync(taskPath, "utf8"));
var type = toBranchType(task.sfcName ?? "");
var originBranch = findOriginBranch(task.sprintId ?? "");
if (!originBranch) {
  if (args["origin-branch"]) {
    originBranch = args["origin-branch"];
    appendFileSync(sprintMapPath, `|${task.sprintId}|${originBranch}
`, "utf8");
    console.error(`\u5DF2\u8FFD\u52A0\u6620\u5C04\uFF1A${task.sprintId} \u2192 ${originBranch}`);
  } else {
    console.error(`sprintId ${task.sprintId} \u5728 assets/sprintId2branch.md \u4E2D\u65E0\u6620\u5C04\u3002`);
    console.error(
      "\u8BF7\u7528 --origin-branch <release-x.y.z> \u63D0\u4F9B\uFF08\u5982 release-5.9.1\uFF09\uFF0C\u7531 skill \u515C\u5E95\u8BE2\u95EE\u540E\u4F20\u5165\u3002"
    );
    process.exit(EXIT_NO_MAPPING);
  }
}
var version = originBranch.replace(/^release-/, "");
var branch = `${type}-${version}-${shortId}`;
console.error(`type         : ${type}`);
console.error(`originBranch : ${originBranch}`);
console.error(`branch       : ${branch}`);
if (dryRun) {
  console.error("\uFF08--dry-run\uFF0C\u672A\u6267\u884C git \u64CD\u4F5C\uFF09");
  process.exit(0);
}
var run = (label, gitArgs) => {
  const r = git(gitArgs);
  if (r.status !== 0) {
    console.error(`${label} \u5931\u8D25\uFF08git exit ${r.status}\uFF09`);
    process.exit(1);
  }
};
run("git fetch", ["fetch"]);
var branchExists = git(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]).status === 0;
if (branchExists) {
  run("git checkout", ["checkout", branch]);
} else {
  run("git checkout -b", ["checkout", "-b", branch, `origin/${originBranch}`]);
}
console.error(`\u5DF2\u5207\u6362\u5230\u5206\u652F ${branch}`);
var branchMeta = {
  branch,
  targetBranch: originBranch,
  version,
  type,
  ticket: shortId
};
var branchMetaPath = resolve2(workflowRoot, shortId, "branch.json");
writeFileSync(branchMetaPath, JSON.stringify(branchMeta, null, 2) + "\n", "utf8");
console.error(`\u5DF2\u5199\u5165\u5206\u652F\u5143\u4FE1\u606F\uFF1A${branchMetaPath}`);
