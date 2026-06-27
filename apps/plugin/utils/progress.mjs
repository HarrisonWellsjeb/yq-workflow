// src/utils/progress.ts
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
var STEPS_DEF = [
  { name: "\u83B7\u53D6\u4EFB\u52A1\u8BE6\u60C5", auto: true },
  { name: "\u5207\u6362\u5206\u652F", auto: true },
  { name: "\u5206\u6790\u4EE3\u7801", auto: false },
  { name: "\u7F16\u7801", auto: false },
  { name: "\u51C6\u5907\u63D0\u4EA4", auto: false },
  { name: "\u63D0\u4EA4\u4EE3\u7801", auto: true },
  { name: "\u9009\u62E9\u8BC4\u5BA1\u4EBA", auto: false },
  { name: "\u521B\u5EFAMR\u7559\u75D5", auto: true }
];
var STATUS = {
  PENDING: "pending",
  DOING: "doing",
  DONE: "done",
  FAILED: "failed"
};
function progressPath(workflowDir, tbId) {
  return join(workflowDir, tbId, "progress.json");
}
function initProgress(workflowDir, tbId) {
  const progress = {
    tbId,
    branch: "",
    steps: STEPS_DEF.map((s) => ({ ...s, status: STATUS.PENDING }))
  };
  const p = progressPath(workflowDir, tbId);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(progress, null, 2)}
`, "utf8");
  return progress;
}
function readProgress(workflowDir, tbId) {
  const p = progressPath(workflowDir, tbId);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function writeProgress(workflowDir, tbId, progress) {
  const p = progressPath(workflowDir, tbId);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(progress, null, 2)}
`, "utf8");
}
function markStep(workflowDir, tbId, name, status) {
  const progress = readProgress(workflowDir, tbId);
  if (!progress) return null;
  const step = progress.steps.find((s) => s.name === name);
  if (step) step.status = status;
  writeProgress(workflowDir, tbId, progress);
  return progress;
}
function setBranch(workflowDir, tbId, branch) {
  const progress = readProgress(workflowDir, tbId);
  if (!progress) return null;
  progress.branch = branch;
  writeProgress(workflowDir, tbId, progress);
  return progress;
}
function findNextActive(progress) {
  return progress.steps.find((s) => s.status !== STATUS.DONE) ?? null;
}
export {
  STATUS,
  STEPS_DEF,
  findNextActive,
  initProgress,
  markStep,
  progressPath,
  readProgress,
  setBranch,
  writeProgress
};
