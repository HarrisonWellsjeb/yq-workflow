#!/usr/bin/env node

// src/hooks/task-dispatch.ts
import { readFileSync as readFileSync2, existsSync as existsSync2 } from "node:fs";
import { dirname as dirname2, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// src/utils/progress.ts
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
var STATUS = {
  PENDING: "pending",
  DOING: "doing",
  DONE: "done",
  FAILED: "failed"
};
function progressPath(workflowDir, tbId2) {
  return join(workflowDir, tbId2, "progress.json");
}
function readProgress(workflowDir, tbId2) {
  const p = progressPath(workflowDir, tbId2);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function writeProgress(workflowDir, tbId2, progress) {
  const p = progressPath(workflowDir, tbId2);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(progress, null, 2)}
`, "utf8");
}
function markStep(workflowDir, tbId2, name, status) {
  const progress = readProgress(workflowDir, tbId2);
  if (!progress) return null;
  const step2 = progress.steps.find((s) => s.name === name);
  if (step2) step2.status = status;
  writeProgress(workflowDir, tbId2, progress);
  return progress;
}
function setBranch(workflowDir, tbId2, branch) {
  const progress = readProgress(workflowDir, tbId2);
  if (!progress) return null;
  progress.branch = branch;
  writeProgress(workflowDir, tbId2, progress);
  return progress;
}
function findNextActive(progress) {
  return progress.steps.find((s) => s.status !== STATUS.DONE) ?? null;
}

// src/hooks/task-dispatch.ts
var __dirname = dirname2(fileURLToPath(import.meta.url));
var PLUGIN_ROOT = join2(__dirname, "..");
var WORKFLOW_DIR = join2(PLUGIN_ROOT, "workflow");
var DEVFLOW = join2(PLUGIN_ROOT, "scripts", "devFlow.mjs");
var PREFIX = "yunqudev:";
var raw = "";
try {
  raw = readFileSync2(0, "utf8");
} catch {
  process.exit(0);
}
var payload = {};
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}
var event = payload.hook_event_name;
var subject = payload.task_subject || "";
var tbId = (payload.task_description || "").trim();
if (!subject.startsWith(PREFIX)) process.exit(0);
var step = subject.slice(PREFIX.length);
if (!tbId) {
  process.stderr.write(`[task-dispatch] task "${subject}" \u7F3A tb-id(description \u5E94\u586B tb-id)
`);
  process.exit(2);
}
var stepFile = (name) => join2(WORKFLOW_DIR, tbId, name);
function readJson(path) {
  if (!existsSync2(path)) return null;
  try {
    return JSON.parse(readFileSync2(path, "utf8"));
  } catch {
    return null;
  }
}
function stripCommitPrefix(s) {
  const m = String(s).match(/^[^\s]+\s+\w+:\s*[A-Z]+-\d+\s+(.+)$/);
  return m ? m[1] : s;
}
function runDevFlow(args) {
  const res = spawnSync("node", [DEVFLOW, ...args], { stdio: "inherit" });
  return res.status ?? 1;
}
function dispatch(step2) {
  switch (step2) {
    case "\u83B7\u53D6\u4EFB\u52A1\u8BE6\u60C5":
      return runDevFlow(["fetch", tbId]);
    case "\u5207\u6362\u5206\u652F": {
      const args = ["branch", tbId];
      const ob = readJson(stepFile("origin-branch.json"));
      if (ob?.originBranch) args.push("--origin-branch", ob.originBranch);
      const code = runDevFlow(args);
      if (code === 0) {
        const meta = readJson(stepFile("branch.json"));
        if (meta?.branch) setBranch(WORKFLOW_DIR, tbId, meta.branch);
      }
      return code;
    }
    case "\u63D0\u4EA4\u4EE3\u7801": {
      const msg = readJson(stepFile("commit-msg.json"));
      if (!msg?.subject) {
        process.stderr.write(
          `[task-dispatch] \u7F3A workflow/${tbId}/commit-msg.json(\u6216\u65E0 subject)\u3002\u5148\u5B8C\u6210"\u51C6\u5907\u63D0\u4EA4"\u5199\u8BE5\u6587\u4EF6\u3002
`
        );
        return 1;
      }
      const args = ["commit", tbId, "--subject", stripCommitPrefix(msg.subject)];
      if (msg.body) args.push("--body", msg.body);
      if (Array.isArray(msg.footer)) msg.footer.forEach((f) => args.push("--footer", f));
      return runDevFlow(args);
    }
    case "\u521B\u5EFAMR\u7559\u75D5": {
      const a = readJson(stepFile("assignee.json"));
      if (!a?.assigneeId) {
        process.stderr.write(
          `[task-dispatch] \u7F3A workflow/${tbId}/assignee.json(\u6216\u65E0 assigneeId)\u3002\u5148\u5B8C\u6210"\u9009\u62E9\u8BC4\u5BA1\u4EBA"\u5199\u8BE5\u6587\u4EF6\u3002
`
        );
        return 1;
      }
      return runDevFlow(["post", tbId, "--assignee-id", String(a.assigneeId)]);
    }
    default:
      return 0;
  }
}
function runAutoIfActive(tbId2) {
  const progress = readProgress(WORKFLOW_DIR, tbId2);
  if (!progress) return;
  const active = findNextActive(progress);
  if (!active || !active.auto) return;
  markStep(WORKFLOW_DIR, tbId2, active.name, STATUS.DOING);
  const code = dispatch(active.name);
  if (code !== 0) {
    markStep(WORKFLOW_DIR, tbId2, active.name, STATUS.FAILED);
    process.stderr.write(
      `[task-dispatch] \u6B65\u9AA4"${active.name}"\u5931\u8D25(exit ${code})\u3002\u5904\u7406\u95EE\u9898\u540E\u91CD\u65B0\u63A8\u8FDB\u8BE5\u6B65\u9AA4\u91CD\u8BD5\u3002
`
    );
    process.exit(2);
  }
  markStep(WORKFLOW_DIR, tbId2, active.name, STATUS.DONE);
}
if (event === "TaskCreated") {
  runAutoIfActive(tbId);
  process.exit(0);
}
if (event === "TaskCompleted") {
  markStep(WORKFLOW_DIR, tbId, step, STATUS.DONE);
  runAutoIfActive(tbId);
  process.exit(0);
}
process.exit(0);
