// src/scripts/addTaskComment.ts
import { existsSync as existsSync4, readFileSync as readFileSync3 } from "node:fs";
import { resolve as resolve2 } from "node:path";
import { fileURLToPath } from "node:url";

// ../../packages/teambition/src/config.ts
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var API_BASE = "https://open.teambition.com/api";
var HOME_FILE = () => join(homedir(), ".yq-workflow", "secrets.json");
var ENV_FILE = () => process.env.YQ_WORKFLOW_CONFIG || process.env.GW_CONFIG;
function readRaw() {
  const candidates = [ENV_FILE(), HOME_FILE()].filter(Boolean);
  for (const f of candidates) {
    if (!existsSync(f)) continue;
    try {
      const raw = JSON.parse(readFileSync(f, "utf8"));
      if (raw && typeof raw === "object") return raw;
    } catch {
      continue;
    }
  }
  return null;
}
var cached;
function secrets() {
  if (cached === void 0) cached = readRaw();
  return cached ?? {};
}
function getTeambitionCredentials() {
  const tb = secrets().teambition ?? {};
  return {
    APP_ID: String(tb.APP_ID ?? ""),
    APP_SECRET: String(tb.APP_SECRET ?? ""),
    ORG_ID: String(tb.ORG_ID ?? ""),
    OPERATOR_ID: String(tb.OPERATOR_ID ?? "")
  };
}

// ../../packages/teambition/src/getAppToken.ts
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

// ../../packages/teambition/src/userToken.ts
import { existsSync as existsSync2, readFileSync as readFileSync2, writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { join as join2, dirname } from "node:path";
var TOKEN_FILE = () => join2(homedir2(), ".yq-workflow", "user-token.json");
function getUserToken() {
  const f = TOKEN_FILE();
  if (!existsSync2(f)) return null;
  try {
    return JSON.parse(readFileSync2(f, "utf8"));
  } catch {
    return null;
  }
}
function saveUserToken(token) {
  const f = TOKEN_FILE();
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(token, null, 2) + "\n", "utf8");
  try {
    chmodSync(f, 384);
  } catch {
  }
}

// ../../packages/teambition/src/token.ts
var REFRESH_LEAD_MS = 60 * 1e3;
var getToken = async () => {
  const token = getUserToken();
  if (!token) {
    throw new Error(
      "\u672A\u767B\u5F55 Teambition\u3002\u8BF7\u5728 opencode \u4E2D\u8C03 yunqudev_login \u5DE5\u5177\uFF0C\u6216\u8FD0\u884C devFlow login\u3002"
    );
  }
  const now = Date.now();
  if (now < token.teambition.appTokenExpireAt - REFRESH_LEAD_MS) {
    return token.teambition.appToken;
  }
  const res = await fetch(`${token.brokerUrl}/auth/appToken`);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`\u83B7\u53D6 appToken \u5931\u8D25\uFF1A${res.status} ${res.statusText} - ${text}`);
  }
  const data = await res.json();
  if (!data.appToken) throw new Error("\u83B7\u53D6 appToken \u5931\u8D25\uFF1A\u54CD\u5E94\u7F3A\u5C11 appToken");
  saveUserToken({
    ...token,
    teambition: {
      ...token.teambition,
      appToken: data.appToken,
      appTokenExpireAt: Date.now() + (data.expire ?? 7200) * 1e3
    }
  });
  return data.appToken;
};

// ../../packages/teambition/src/request.ts
var REFRESH_LEAD_MS2 = 60 * 1e3;
var cachedAppToken = null;
var appTokenExpireAt = 0;
var request = async (path, options = {}) => {
  const { body, headers, operatorId } = options;
  const method = options.method || "GET";
  const reqHeaders = {
    ...body !== void 0 ? { "Content-Type": "application/json" } : {},
    ...headers
  };
  const userToken = getUserToken();
  if (userToken) {
    const appToken = await getToken();
    reqHeaders.Authorization = `Bearer ${appToken}`;
    reqHeaders["X-Tenant-Id"] = userToken.teambition.orgId;
    reqHeaders["X-Tenant-Type"] = "organization";
    const opId = operatorId || userToken.teambition.userId;
    if (opId) reqHeaders["x-operator-id"] = opId;
  } else {
    const now = Date.now();
    if (!cachedAppToken || now >= appTokenExpireAt - REFRESH_LEAD_MS2) {
      const { appToken, expire } = await getAppToken();
      cachedAppToken = appToken;
      appTokenExpireAt = Date.now() + expire * 1e3;
    }
    const { ORG_ID, OPERATOR_ID } = getTeambitionCredentials();
    reqHeaders.Authorization = `Bearer ${cachedAppToken}`;
    reqHeaders["X-Tenant-Id"] = ORG_ID;
    reqHeaders["X-Tenant-Type"] = "organization";
    const opId = operatorId || OPERATOR_ID;
    if (opId) reqHeaders["x-operator-id"] = opId;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== void 0 ? JSON.stringify(body) : void 0
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Teambition \u8BF7\u6C42\u5931\u8D25 ${method} ${path}\uFF1A${res.status} ${res.statusText} - ${text}`
    );
  }
  return res.json();
};

// ../../packages/teambition/src/addTaskComment.ts
var addTaskComment = async (taskId, payload, operatorId) => {
  if (!taskId) {
    throw new Error("taskId \u4E0D\u80FD\u4E3A\u7A7A");
  }
  if (!payload?.content) {
    throw new Error("content \u4E0D\u80FD\u4E3A\u7A7A");
  }
  return request(`/v3/task/${taskId}/comment`, {
    method: "POST",
    operatorId,
    body: {
      content: payload.content,
      renderMode: payload.renderMode,
      fileTokens: payload.fileTokens,
      mentionUserIds: payload.mentionUserIds
    }
  });
};

// src/utils/projectRoot.ts
import { existsSync as existsSync3 } from "node:fs";
import { dirname as dirname2, resolve, join as join3 } from "node:path";
function resolveProjectRoot(start = process.cwd()) {
  let dir = resolve(start);
  for (; ; ) {
    if (existsSync3(join3(dir, ".git"))) return dir;
    const parent = dirname2(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}
function resolveWorkflowRoot(start = process.cwd()) {
  return join3(resolveProjectRoot(start), ".yunqudev", "workflow");
}

// src/scripts/addTaskComment.ts
var MENTION_LIMIT = 30;
var USAGE = '\u7528\u6CD5: node addTaskComment.js --tb-id <\u77ED\u7F16\u53F7> [--mr | --content <\u8BC4\u8BBA\u5185\u5BB9>] [--render-mode <\u683C\u5F0F>] [--file-tokens a,b] [--mention-user-ids a,b]\n      node addTaskComment.js --content <\u8BC4\u8BBA\u5185\u5BB9> --task-id <\u957Fid>\n\u793A\u4F8B: node addTaskComment.js --tb-id LTNQ-19995 --mr                       # mr \u7559\u75D5\uFF1A\u81EA\u52A8\u8BFB mr.json/branch.json \u62FC mr \u8BC4\u8BBA\n      node addTaskComment.js --content "\u5DF2\u4FEE\u590D" --tb-id LTNQ-19995          # \u81EA\u5B9A\u4E49\u8BC4\u8BBA\n      node addTaskComment.js --content "x" --render-mode plain --tb-id LTNQ-19995   # \u539F\u6587\u8F93\u51FA';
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
  const file = resolve2(resolveWorkflowRoot(), tbId, name);
  if (!existsSync4(file)) {
    throw new Error(`\u672A\u627E\u5230 ${file}\uFF0C\u8BF7\u786E\u8BA4 ${tbId} \u5DF2\u901A\u8FC7\u5BF9\u5E94\u6B65\u9AA4\u843D\u76D8`);
  }
  return JSON.parse(readFileSync3(file, "utf8"));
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
      throw new Error(
        "\u7F3A\u5C11\u8BC4\u8BBA\u5185\u5BB9\uFF1A\u7528 --mr \u53D1\u9001\u56FA\u5B9A mr \u7559\u75D5\u8BC4\u8BBA\uFF0C\u6216\u7528 --content <\u8BC4\u8BBA\u5185\u5BB9> \u81EA\u5B9A\u4E49"
      );
    }
    finalContent = content;
  }
  if (mentionUserIds && mentionUserIds.length > MENTION_LIMIT) {
    throw new Error(
      `--mention-user-ids \u8D85\u8FC7\u5355\u6B21\u4E0A\u9650 ${MENTION_LIMIT}\uFF08\u5F53\u524D ${mentionUserIds.length}\uFF09`
    );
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
export {
  sendTaskComment
};
