#!/usr/bin/env node

// src/scripts/fetchTaskOnStart.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { dirname as dirname2, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";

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
function progressPath(workflowDir, tbId2) {
  return join(workflowDir, tbId2, "progress.json");
}
function initProgress(workflowDir, tbId2) {
  const progress = {
    tbId: tbId2,
    branch: "",
    steps: STEPS_DEF.map((s) => ({ ...s, status: STATUS.PENDING }))
  };
  const p = progressPath(workflowDir, tbId2);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(progress, null, 2)}
`, "utf8");
  return progress;
}

// src/scripts/fetchTaskOnStart.ts
var __dirname = dirname2(fileURLToPath(import.meta.url));
var WORKFLOW_DIR = join2(__dirname, "..", "workflow");
var input = {};
try {
  input = JSON.parse(readFileSync2(0, "utf8"));
} catch {
  process.exit(0);
}
var ids = String(input.command_args ?? "").split(/[\s,]+/).filter(Boolean);
if (ids.length === 0) {
  process.exit(0);
}
var tbId = ids[0];
try {
  const progressPath2 = join2(WORKFLOW_DIR, tbId, "progress.json");
  if (!existsSync2(progressPath2)) {
    initProgress(WORKFLOW_DIR, tbId);
    process.stderr.write(
      `[fetchTaskOnStart] \u5DF2\u521D\u59CB\u5316 ${tbId} \u7684\u5F00\u53D1\u6D41\u7A0B\u72B6\u6001\u673A\uFF08workflow/${tbId}/progress.json\uFF09
`
    );
  }
} catch (err) {
  process.stderr.write(
    `[fetchTaskOnStart] \u521D\u59CB\u5316 ${tbId} \u7684 progress.json \u5931\u8D25\uFF08\u975E\u963B\u65AD\uFF09\uFF1A${err.message}
`
  );
}
var output = {
  hookSpecificOutput: {
    hookEventName: "UserPromptExpansion",
    additionalContext: `\u5F00\u53D1\u6D41\u7A0B\u72B6\u6001\u673A\u5DF2\u5C31\u7EEA\uFF1A\u8BFB\u53D6 \${CLAUDE_PLUGIN_ROOT}/workflow/${tbId}/progress.json\u3002\u5148\u4E00\u6B21\u6027 TaskCreate \u5168\u90E8 8 \u6B65\uFF08subject="yunqudev:<\u6B65\u9AA4\u540D>"\u3001description="${tbId}"\uFF0C\u6B65\u9AA4\u540D\u89C1 progress.json \u7684 steps\uFF09\uFF0C\u518D\u6309\u5E8F\u63A8\u8FDB\u2014\u2014auto \u6B65\u9AA4\uFF08\u83B7\u53D6\u4EFB\u52A1\u8BE6\u60C5/\u5207\u6362\u5206\u652F/\u63D0\u4EA4\u4EE3\u7801/\u521B\u5EFAMR\u7559\u75D5\uFF09\u7531 hook \u81EA\u52A8\u8DD1\uFF08\u5EFA task \u65F6\u8DD1\u524D\u5BFC\u3001\u4E0A\u4E00\u6B65\u5B8C\u6210\u65F6\u94FE\u5F0F\u8DD1\u540E\u7EED\uFF09\uFF0C\u667A\u80FD\u6B65\u9AA4\uFF08\u5206\u6790\u4EE3\u7801/\u7F16\u7801/\u51C6\u5907\u63D0\u4EA4/\u9009\u62E9\u8BC4\u5BA1\u4EBA\uFF09\u7531\u4F60\u4EB2\u81EA\u5B8C\u6210\uFF1B\u6BCF\u6B65 done \u540E TaskUpdate \u6807 completed\u3002`
  }
};
process.stdout.write(JSON.stringify(output));
