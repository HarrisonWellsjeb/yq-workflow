#!/usr/bin/env node

// src/scripts/afterMrTrace.ts
import { existsSync as existsSync5, readFileSync as readFileSync5, writeFileSync, appendFileSync } from "node:fs";
import { dirname as dirname4, resolve as resolve4, join as join2 } from "node:path";
import { fileURLToPath as fileURLToPath4 } from "node:url";

// src/scripts/addTaskComment.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// ../../packages/openapi/src/config.ts
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var HOME_FILE = () => join(homedir(), ".yq-workflow", "secrets.json");
var ENV_FILE = () => process.env.YQ_WORKFLOW_CONFIG || process.env.GW_CONFIG;
var EMPTY = {
  teambition: { APP_ID: "", APP_SECRET: "", ORG_ID: "", OPERATOR_ID: "" },
  gitlab: { TOKEN: "" }
};
function parseFile(file) {
  if (!file || !existsSync(file)) return null;
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const obj = raw;
  const tb = obj.teambition ?? {};
  const gl = obj.gitlab ?? {};
  return {
    teambition: {
      APP_ID: String(tb.APP_ID ?? ""),
      APP_SECRET: String(tb.APP_SECRET ?? ""),
      ORG_ID: String(tb.ORG_ID ?? ""),
      OPERATOR_ID: String(tb.OPERATOR_ID ?? "")
    },
    gitlab: {
      TOKEN: String(gl.TOKEN ?? ""),
      API_BASE: gl.API_BASE ? String(gl.API_BASE) : void 0,
      webhookSecret: gl.webhookSecret ? String(gl.webhookSecret) : void 0
    }
  };
}
var cached = null;
function loadSecrets(opts) {
  if (opts?.explicit) {
    const secrets2 = parseFile(opts.explicit) ?? EMPTY;
    return { secrets: secrets2, source: "explicit", file: opts.explicit };
  }
  if (cached) return cached;
  const envFile = ENV_FILE();
  if (envFile) {
    const secrets2 = parseFile(envFile);
    if (secrets2) {
      cached = { secrets: secrets2, source: "env", file: envFile };
      return cached;
    }
  }
  const homeFile = HOME_FILE();
  const secrets = parseFile(homeFile);
  cached = { secrets: secrets ?? EMPTY, source: "home", file: homeFile };
  return cached;
}

// ../../packages/openapi/src/teambition/config.ts
var API_BASE = "https://open.teambition.com/api";
function getTeambitionCredentials() {
  return loadSecrets().secrets.teambition;
}

// ../../packages/openapi/src/teambition/getAppToken.ts
var getAppToken = async () => {
  const { APP_ID, APP_SECRET } = getTeambitionCredentials();
  if (!APP_ID || !APP_SECRET) {
    throw new Error(
      "\u7F3A\u5C11 teambition \u51ED\u8BC1\uFF08APP_ID/APP_SECRET\uFF09\u3002\u8BF7\u914D\u7F6E YQ_WORKFLOW_CONFIG \u6216\u586B\u5199 ~/.yq-workflow/secrets.json \u7684 teambition \u6BB5\u3002"
    );
  }
  const res = await fetch(`${API_BASE}/appToken`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appId: APP_ID, appSecret: APP_SECRET })
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`\u83B7\u53D6\u5E94\u7528\u6388\u6743 Token \u5931\u8D25\uFF1A${res.status} ${res.statusText} - ${text}`);
  }
  const data = await res.json();
  const appToken = data?.appToken;
  const expire = data?.expire ?? 0;
  if (!appToken) {
    throw new Error("\u83B7\u53D6\u5E94\u7528\u6388\u6743 Token \u5931\u8D25\uFF1A\u54CD\u5E94\u7F3A\u5C11 appToken");
  }
  return { appToken, expire };
};

// ../../packages/openapi/src/teambition/token.ts
var cachedToken = null;
var expireAt = 0;
var inflight = null;
var REFRESH_LEAD_MS = 60 * 1e3;
var getToken = async () => {
  const now2 = Date.now();
  if (cachedToken && now2 < expireAt - REFRESH_LEAD_MS) {
    return cachedToken;
  }
  if (inflight) {
    return inflight;
  }
  inflight = (async () => {
    try {
      const { appToken, expire } = await getAppToken();
      cachedToken = appToken;
      expireAt = Date.now() + expire * 1e3;
      return cachedToken;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
};

// ../../packages/openapi/src/teambition/request.ts
var request = async (path, options = {}) => {
  const token = await getToken();
  const { ORG_ID, OPERATOR_ID } = getTeambitionCredentials();
  const { body, headers } = options;
  const method = options.method || "GET";
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Tenant-Id": ORG_ID,
      "X-Tenant-Type": "organization",
      "x-operator-id": OPERATOR_ID,
      ...body !== void 0 ? { "Content-Type": "application/json" } : {},
      ...headers
    },
    body: body !== void 0 ? JSON.stringify(body) : void 0
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Teambition \u8BF7\u6C42\u5931\u8D25 ${method} ${path}\uFF1A${res.status} ${res.statusText} - ${text}`);
  }
  return res.json();
};

// ../../packages/openapi/src/teambition/getTaskTfs.ts
var getTaskTfs = async (taskId) => {
  if (!taskId) {
    throw new Error("taskId \u4E0D\u80FD\u4E3A\u7A7A");
  }
  return request(`/v3/task/${taskId}/tfs`);
};
var listTaskTfs = async (taskId) => {
  const data = await getTaskTfs(taskId);
  const nodes = Array.isArray(data?.result) ? data.result : [];
  return nodes.filter((n) => !n.isDeleted).map((n) => ({ id: n.id, name: n.name, kind: n.kind, pos: n.pos })).sort((a, b) => a.pos - b.pos);
};

// ../../packages/openapi/src/teambition/updateTaskTfs.ts
var updateTaskTfs = async (taskId, payload) => {
  if (!taskId) {
    throw new Error("taskId \u4E0D\u80FD\u4E3A\u7A7A");
  }
  if (!payload?.taskflowstatusId) {
    throw new Error("taskflowstatusId \u4E0D\u80FD\u4E3A\u7A7A");
  }
  return request(`/v3/task/${taskId}/taskflowstatus`, {
    method: "PUT",
    body: {
      taskflowstatusId: payload.taskflowstatusId,
      tfsName: payload.tfsName,
      tfsUpdateNote: payload.tfsUpdateNote
    }
  });
};
var updateTaskTfsByName = async (taskId, statusName, note) => {
  if (!taskId) {
    throw new Error("taskId \u4E0D\u80FD\u4E3A\u7A7A");
  }
  if (!statusName) {
    throw new Error("statusName \u4E0D\u80FD\u4E3A\u7A7A");
  }
  const nodes = await listTaskTfs(taskId);
  const target = nodes.find((n) => n.name === statusName);
  if (!target) {
    throw new Error(
      `\u72B6\u6001\u300C${statusName}\u300D\u4E0D\u5728\u53EF\u7528\u6D41\u7A0B\u8282\u70B9\u4E2D\uFF0C\u53EF\u9009\uFF1A${nodes.map((n) => n.name).join("\u3001")}`
    );
  }
  return updateTaskTfs(taskId, {
    taskflowstatusId: target.id,
    tfsName: target.name,
    tfsUpdateNote: note
  });
};

// ../../packages/openapi/src/teambition/addTaskComment.ts
var addTaskComment = async (taskId, payload) => {
  if (!taskId) {
    throw new Error("taskId \u4E0D\u80FD\u4E3A\u7A7A");
  }
  if (!payload?.content) {
    throw new Error("content \u4E0D\u80FD\u4E3A\u7A7A");
  }
  return request(`/v3/task/${taskId}/comment`, {
    method: "POST",
    body: {
      content: payload.content,
      renderMode: payload.renderMode,
      fileTokens: payload.fileTokens,
      mentionUserIds: payload.mentionUserIds
    }
  });
};

// ../../packages/openapi/src/teambition/updateTaskCustomfield.ts
var updateTaskCustomfield = async (taskId, customfieldId, value) => {
  if (!taskId) {
    throw new Error("taskId \u4E0D\u80FD\u4E3A\u7A7A");
  }
  if (!customfieldId) {
    throw new Error("customfieldId \u4E0D\u80FD\u4E3A\u7A7A");
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("value \u4E0D\u80FD\u4E3A\u7A7A");
  }
  return request(`/v3/task/${taskId}/customfield/${customfieldId}/update`, {
    method: "POST",
    body: { value }
  });
};

// ../../packages/openapi/src/teambition/getRtfRender.ts
var DEFECT_REASON_CFID = "6752956d1e0a93ec36f426b1";

// ../../packages/openapi/src/teambition/createRtfToken.ts
var createRtfToken = async (scope, markdown) => {
  if (!scope) {
    throw new Error("scope \u4E0D\u80FD\u4E3A\u7A7A");
  }
  if (!markdown) {
    throw new Error("markdown \u4E0D\u80FD\u4E3A\u7A7A");
  }
  const data = await request("/v3/rtf/token/create", {
    method: "POST",
    body: { scope, markdown }
  });
  return data?.result?.rtfValueToken ?? "";
};

// ../../packages/openapi/src/gitlab/mergeMembersCache.ts
var DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1e3;

// src/scripts/addTaskComment.ts
var __dirname = dirname(fileURLToPath(import.meta.url));
var MENTION_LIMIT = 30;
var USAGE = '\u7528\u6CD5: node addTaskComment.mjs --tb-id <\u77ED\u7F16\u53F7> [--mr | --content <\u8BC4\u8BBA\u5185\u5BB9>] [--render-mode <\u683C\u5F0F>] [--file-tokens a,b] [--mention-user-ids a,b]\n      node addTaskComment.mjs --content <\u8BC4\u8BBA\u5185\u5BB9> --task-id <\u957Fid>\n\u793A\u4F8B: node addTaskComment.mjs --tb-id LTNQ-19995 --mr                       # mr \u7559\u75D5\uFF1A\u81EA\u52A8\u8BFB mr.json/branch.json \u62FC mr \u8BC4\u8BBA\n      node addTaskComment.mjs --content "\u5DF2\u4FEE\u590D" --tb-id LTNQ-19995          # \u81EA\u5B9A\u4E49\u8BC4\u8BBA\n      node addTaskComment.mjs --content "x" --render-mode plain --tb-id LTNQ-19995   # \u539F\u6587\u8F93\u51FA';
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
var toArray = (v) => v === void 0 ? void 0 : String(v).split(",").map((s) => s.trim()).filter(Boolean);
var readWorkflowJson = (tbId, name) => {
  const file = resolve(__dirname, "..", "workflow", tbId, name);
  if (!existsSync2(file)) {
    throw new Error(`\u672A\u627E\u5230 ${file}\uFF0C\u8BF7\u786E\u8BA4 ${tbId} \u5DF2\u901A\u8FC7\u5BF9\u5E94\u6B65\u9AA4\u843D\u76D8`);
  }
  return JSON.parse(readFileSync2(file, "utf8"));
};
var buildMrContent = (tbId) => {
  const mr = readWorkflowJson(tbId, "mr.json");
  const branch = readWorkflowJson(tbId, "branch.json");
  const merger = mr.assignee?.name ?? mr.assignee?.username ?? "";
  return `**MR**: ${mr.web_url}
**\u5206\u652F**\uFF1A ${branch.branch}
**\u5408\u5E76\u4EBA**\uFF1A ${merger}`;
};
var sendTaskComment = async (opts) => {
  const { taskId: taskIdArg, tbId, mr, content, renderMode, fileTokens, mentionUserIds } = opts;
  let taskId = taskIdArg;
  if (!taskId) {
    if (!tbId) throw new Error("\u5FC5\u987B\u63D0\u4F9B --tb-id \u6216 --task-id \u4E4B\u4E00");
    taskId = readWorkflowJson(tbId, "task.json").taskId;
    if (!taskId) throw new Error(`${tbId}/task.json \u4E2D\u7F3A\u5C11 taskId`);
  }
  let finalContent;
  if (mr) {
    if (!tbId) {
      throw new Error("--mr \u9700\u8981\u4ECE workflow/<tb-id>/ \u8BFB\u53D6 mr.json \u4E0E branch.json\uFF0C\u5FC5\u987B\u63D0\u4F9B --tb-id");
    }
    finalContent = buildMrContent(tbId);
  } else {
    if (content === void 0) {
      throw new Error("\u7F3A\u5C11\u8BC4\u8BBA\u5185\u5BB9\uFF1A\u7528 --mr \u53D1\u9001\u56FA\u5B9A mr \u7559\u75D5\u8BC4\u8BBA\uFF0C\u6216\u7528 --content <\u8BC4\u8BBA\u5185\u5BB9> \u81EA\u5B9A\u4E49");
    }
    finalContent = content;
  }
  if (mentionUserIds && mentionUserIds.length > MENTION_LIMIT) {
    throw new Error(`--mention-user-ids \u8D85\u8FC7\u5355\u6B21\u4E0A\u9650 ${MENTION_LIMIT}\uFF08\u5F53\u524D ${mentionUserIds.length}\uFF09`);
  }
  const payload = {
    content: finalContent,
    renderMode: renderMode !== void 0 ? renderMode : "markdown"
  };
  if (fileTokens !== void 0) payload.fileTokens = fileTokens;
  if (mentionUserIds !== void 0) payload.mentionUserIds = mentionUserIds;
  return addTaskComment(taskId, payload);
};
var main = (argv) => {
  const args = parseArgs(argv, ["mr"]);
  const opts = {
    taskId: args["task-id"],
    tbId: args["tb-id"],
    mr: args.mr === true,
    content: args["content"],
    renderMode: args["render-mode"],
    fileTokens: toArray(args["file-tokens"]),
    mentionUserIds: toArray(args["mention-user-ids"])
  };
  console.error(`taskId : ${opts.taskId || `\u5F85\u4ECE ${opts.tbId}/task.json \u89E3\u6790`}`);
  if (opts.mr) console.error("\u8BC4\u8BBA\u5185\u5BB9\uFF1Amr \u7559\u75D5\u6837\u677F");
  console.error("\u53D1\u8868\u8BC4\u8BBA\u4E2D...");
  sendTaskComment(opts).then((res) => console.log(JSON.stringify(res))).catch((err) => {
    console.error(`\u9519\u8BEF\uFF1A${err.message}`);
    if (/必须提供 --tb-id 或 --task-id/.test(err.message)) console.error(USAGE);
    process.exit(1);
  });
};
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}

// src/scripts/updateDefectReason.ts
import { existsSync as existsSync3, readFileSync as readFileSync3 } from "node:fs";
import { dirname as dirname2, resolve as resolve2 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var __dirname2 = dirname2(fileURLToPath2(import.meta.url));
var DEFECT_SFC_NAME = "\u7F3A\u9677";
var FIELD_TITLE = "\u7F3A\u9677\u539F\u56E0\u548C\u4FEE\u590D\u65B9\u6848";
var USAGE2 = "\u7528\u6CD5: node updateDefectReason.mjs --tb-id <\u77ED\u7F16\u53F7>\n\u793A\u4F8B: node updateDefectReason.mjs --tb-id LTNQ-19995\n\u8BF4\u660E: \u4EC5\u7F3A\u9677\u4EFB\u52A1\uFF1B\u8BFB workflow/<tb-id>/defect.md(markdown) \u5199\u56DE\u300C\u7F3A\u9677\u539F\u56E0\u548C\u4FEE\u590D\u65B9\u6848\u300Dcustomfield";
var parseArgs2 = (argv, booleans = []) => {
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
var readWorkflowJson2 = (tbId, name) => {
  const file = resolve2(__dirname2, "..", "workflow", tbId, name);
  if (!existsSync3(file)) {
    throw new Error(`\u672A\u627E\u5230 ${file}\uFF0C\u8BF7\u786E\u8BA4 ${tbId} \u5DF2\u901A\u8FC7\u5BF9\u5E94\u6B65\u9AA4\u843D\u76D8`);
  }
  return JSON.parse(readFileSync3(file, "utf8"));
};
var readDefectMarkdown = (tbId) => {
  const defectFile = resolve2(__dirname2, "..", "workflow", tbId, "defect.md");
  if (!existsSync3(defectFile)) {
    throw new Error(`\u672A\u627E\u5230 ${defectFile}\uFF0C\u8BF7\u5728 start\u300C\u5206\u6790\u4EE3\u7801\u300D\u9636\u6BB5\u5199\u5165\u7F3A\u9677\u539F\u56E0/\u4FEE\u590D\u65B9\u6848\uFF08markdown\uFF09`);
  }
  const markdown = readFileSync3(defectFile, "utf8").trim();
  if (!markdown) throw new Error(`${defectFile} \u5185\u5BB9\u4E3A\u7A7A`);
  return markdown;
};
var writeDefectReason = async (tbId) => {
  if (!tbId) throw new Error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A--tb-id");
  const task = readWorkflowJson2(tbId, "task.json");
  if (task.sfcName !== DEFECT_SFC_NAME) {
    return { skipped: true, reason: `\u975E\u7F3A\u9677\u4EFB\u52A1\uFF08sfcName=${task.sfcName || "\u672A\u77E5"}\uFF09\uFF0C\u65E0\u9700\u66F4\u65B0\u7F3A\u9677\u539F\u56E0\u5B57\u6BB5\uFF0C\u8DF3\u8FC7` };
  }
  const taskId = task.taskId;
  if (!taskId) throw new Error(`${tbId}/task.json \u4E2D\u7F3A\u5C11 taskId`);
  const markdown = readDefectMarkdown(tbId);
  const token = await createRtfToken(`task:${taskId}`, markdown);
  if (!token) throw new Error("\u672A\u62FF\u5230 rtfValueToken");
  const res = await updateTaskCustomfield(taskId, DEFECT_REASON_CFID, [
    { title: FIELD_TITLE, metaString: token }
  ]);
  return { skipped: false, res };
};
var main2 = (argv) => {
  const tbId = parseArgs2(argv)["tb-id"];
  writeDefectReason(tbId).then((out) => {
    if (out.skipped) {
      console.error(out.reason);
      process.exit(0);
    }
    console.log(JSON.stringify(out.res));
  }).catch((err) => {
    console.error(`\u9519\u8BEF\uFF1A${err.message}`);
    if (/缺少必填参数：--tb-id/.test(err.message)) console.error(USAGE2);
    process.exit(1);
  });
};
if (process.argv[1] === fileURLToPath2(import.meta.url)) {
  main2(process.argv.slice(2));
}

// src/scripts/updateTaskTfs.ts
import { existsSync as existsSync4, readFileSync as readFileSync4 } from "node:fs";
import { dirname as dirname3, resolve as resolve3 } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var __dirname3 = dirname3(fileURLToPath3(import.meta.url));
var USAGE3 = "\u7528\u6CD5: node updateTaskTfs.mjs --status <\u72B6\u6001\u540D> --tb-id <\u77ED\u7F16\u53F7> [--note <\u6D41\u8F6C\u8BF4\u660E>]\n      node updateTaskTfs.mjs --status <\u72B6\u6001\u540D> --task-id <\u957Fid>\n      node updateTaskTfs.mjs --tb-id <\u77ED\u7F16\u53F7> --list   # \u5217\u51FA\u53EF\u7528\u6D41\u7A0B\u8282\u70B9\n\u793A\u4F8B: node updateTaskTfs.mjs --status \u963B\u585E --tb-id LTNQ-19995";
var parseArgs3 = (argv, booleans = []) => {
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
var readWorkflowJson3 = (tbId, name) => {
  const file = resolve3(__dirname3, "..", "workflow", tbId, name);
  if (!existsSync4(file)) {
    throw new Error(`\u672A\u627E\u5230 ${file}\uFF0C\u8BF7\u786E\u8BA4 ${tbId} \u5DF2\u901A\u8FC7\u5BF9\u5E94\u6B65\u9AA4\u843D\u76D8`);
  }
  return JSON.parse(readFileSync4(file, "utf8"));
};
var resolveTaskId = async (taskIdArg, tbId) => {
  if (taskIdArg) return taskIdArg;
  if (!tbId) throw new Error("\u5FC5\u987B\u63D0\u4F9B --tb-id \u6216 --task-id \u4E4B\u4E00");
  const taskId = readWorkflowJson3(tbId, "task.json").taskId;
  if (!taskId) throw new Error(`${tbId}/task.json \u4E2D\u7F3A\u5C11 taskId`);
  return taskId;
};
var changeTaskStatus = async (opts) => {
  const { status, tbId, taskId, note, list } = opts;
  if (list) {
    const taskflowstatusId2 = await resolveTaskId(taskId, tbId);
    const nodes = await listTaskTfs(taskflowstatusId2);
    return { list: true, nodes };
  }
  if (!status) throw new Error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A--status");
  const taskflowstatusId = await resolveTaskId(taskId, tbId);
  return updateTaskTfsByName(taskflowstatusId, status, note);
};
var main3 = (argv) => {
  const args = parseArgs3(argv, ["list"]);
  const opts = {
    status: args["status"],
    tbId: args["tb-id"],
    taskId: args["task-id"],
    note: args["note"],
    list: args.list === true
  };
  if (!opts.status && !opts.list) {
    console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A--status");
    console.error(USAGE3);
    process.exit(1);
  }
  console.error(`taskId : ${opts.taskId || `\u5F85\u4ECE ${opts.tbId}/task.json \u89E3\u6790`}`);
  changeTaskStatus(opts).then((out) => {
    const result = out;
    if (result.list) {
      console.error("\u53EF\u7528\u6D41\u7A0B\u8282\u70B9\uFF08\u6309\u5DE5\u4F5C\u6D41\u987A\u5E8F\uFF09:");
      for (const n of result.nodes || []) {
        console.error(`  [${(n.kind || "").padEnd(6)}] ${n.name}  \u2192  ${n.id}`);
      }
      process.exit(0);
    }
    console.error(`\u6D41\u8F6C\u72B6\u6001: ${opts.status}${opts.note ? `\uFF08${opts.note}\uFF09` : ""}`);
    console.log(JSON.stringify(out));
  }).catch((err) => {
    console.error(`\u9519\u8BEF\uFF1A${err.message}`);
    process.exit(1);
  });
};
if (process.argv[1] === fileURLToPath3(import.meta.url)) {
  main3(process.argv.slice(2));
}

// src/scripts/afterMrTrace.ts
var __dirname4 = dirname4(fileURLToPath4(import.meta.url));
var workflowRoot = resolve4(__dirname4, "..", "workflow");
var log = (msg) => {
  process.stderr.write(`[afterMrTrace] ${msg}
`);
};
var parseArgs4 = (argv, booleans = []) => {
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
var ticket = parseArgs4(process.argv.slice(2))["tb-id"];
if (!ticket) {
  console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A--tb-id <shortId>");
  console.error("\u7528\u6CD5: node afterMrTrace.mjs --tb-id <shortId>");
  console.error("\u793A\u4F8B: node afterMrTrace.mjs --tb-id LTNQ-19978");
  process.exit(1);
}
var taskDir = resolve4(workflowRoot, ticket);
log(`\u6309 --tb-id \u7559\u75D5 ${ticket}`);
if (!existsSync5(join2(taskDir, "mr.json"))) {
  log(`${ticket}/mr.json \u4E0D\u5B58\u5728\uFF0C\u8BF7\u5148 createMr \u540E\u518D\u7559\u75D5`);
  process.exit(1);
}
var tracedFile = join2(taskDir, "traced.json");
var traceLogFile = join2(taskDir, "trace.log");
var traced = { actions: {} };
if (existsSync5(tracedFile)) {
  try {
    traced = JSON.parse(readFileSync5(tracedFile, "utf8"));
  } catch {
    traced = { actions: {} };
  }
}
traced.actions = traced.actions || {};
var actions = [
  { key: "comment", name: "\u8BC4\u8BBA mr", run: () => sendTaskComment({ tbId: ticket, mr: true }) },
  { key: "defectReason", name: "\u66F4\u65B0\u7F3A\u9677\u539F\u56E0", run: () => writeDefectReason(ticket) },
  { key: "status", name: "\u6539\u72B6\u6001\u4E3A\u963B\u585E", run: () => changeTaskStatus({ tbId: ticket, status: "\u963B\u585E" }) }
];
var pending = actions.filter((a) => !traced.actions[a.key]?.ok);
if (pending.length === 0) {
  log(`${ticket} \u5168\u90E8\u7559\u75D5\u52A8\u4F5C\u5DF2\u6210\u529F\uFF0C\u8DF3\u8FC7`);
  process.exit(0);
}
log(`\u4E3A ${ticket} \u7559\u75D5\uFF08${pending.map((a) => a.name).join(" / ")}\uFF09\uFF0Cnode ${process.version}`);
var results = await Promise.allSettled(pending.map((a) => a.run()));
var now = (/* @__PURE__ */ new Date()).toISOString();
var lines = [`[${now}] node ${process.version}`];
pending.forEach((a, i) => {
  const r = results[i];
  let ok = false;
  let error = null;
  let detail = null;
  if (r.status === "fulfilled") {
    ok = true;
    const val = r.value;
    if (val && val.skipped) detail = val.reason || null;
  } else {
    error = r.reason instanceof Error ? r.reason.message : String(r.reason);
  }
  const verdict = ok ? detail ? `\u8DF3\u8FC7\uFF1A${detail}` : "OK" : `FAIL\uFF1A${error}`;
  log(`${a.name}: ${ok ? "\u6210\u529F" : "\u5931\u8D25"}${detail ? `\uFF08\u8DF3\u8FC7\uFF1A${detail}\uFF09` : error ? `\uFF08${error}\uFF09` : ""}`);
  traced.actions[a.key] = {
    ok,
    at: now,
    ...error ? { error } : {},
    ...detail ? { detail } : {}
  };
  lines.push(`  ${a.name} (${a.key}): ${verdict}`);
});
writeFileSync(tracedFile, JSON.stringify({ ticket, actions: traced.actions }, null, 2) + "\n", "utf8");
appendFileSync(traceLogFile, lines.join("\n") + "\n", "utf8");
var allOk = actions.every((a) => traced.actions[a.key]?.ok);
if (allOk) {
  const progressPath = join2(taskDir, "progress.md");
  if (existsSync5(progressPath)) {
    const md = readFileSync5(progressPath, "utf8");
    writeFileSync(
      progressPath,
      md.replace(/- \[ \] 提交MR \+ teambition留痕/, "- [x] \u63D0\u4EA4MR + teambition\u7559\u75D5"),
      "utf8"
    );
    log("\u5DF2\u52FE\u9009 progress.md\u300C\u63D0\u4EA4MR + teambition\u7559\u75D5\u300D");
  }
  log(`${ticket} \u7559\u75D5\u5B8C\u6210`);
} else {
  log(`${ticket} \u7559\u75D5\u672A\u5168\u90E8\u6210\u529F\uFF08\u8BE6\u89C1 trace.log\uFF09\uFF0Cprogress.md \u6682\u4E0D\u52FE\u9009\uFF0C\u91CD\u8DD1\u672C\u547D\u4EE4\u8865\u505A`);
}
