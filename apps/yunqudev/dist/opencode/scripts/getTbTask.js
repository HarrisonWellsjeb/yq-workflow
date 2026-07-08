// src/scripts/getTbTask.ts
import { writeFileSync as writeFileSync2, mkdirSync as mkdirSync2 } from "node:fs";
import { resolve as resolve2 } from "node:path";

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

// ../../packages/teambition/src/getTaskDetail.ts
var getTaskDetail = async (shortIds, operatorId) => {
  const ids = Array.isArray(shortIds) ? shortIds : [shortIds];
  if (ids.length === 0) {
    throw new Error("shortIds \u4E0D\u80FD\u4E3A\u7A7A");
  }
  return request(`/v3/task/query?shortIds=${ids.join(",")}`, { operatorId });
};

// ../../packages/teambition/src/searchScenarioFieldConfig.ts
var searchScenarioFieldConfig = async (projectId, operatorId) => {
  if (!projectId) {
    throw new Error("projectId \u4E0D\u80FD\u4E3A\u7A7A");
  }
  return request(`/v3/project/${projectId}/scenariofieldconfig/search`, { operatorId });
};

// src/utils/buildTaskUrl.ts
var buildTaskUrl = (projectId, sprintId, taskId) => {
  if (!projectId || !sprintId || !taskId) {
    throw new Error("projectId\u3001sprintId\u3001taskId \u90FD\u4E0D\u80FD\u4E3A\u7A7A");
  }
  return `https://www.teambition.com/project/${projectId}/sprint/section/${sprintId}/task/${taskId}`;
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

// src/scripts/getTbTask.ts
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
var pickFields = (task) => {
  const { content, customfields, note, projectId, sfcId, sprintId, taskId, tfsId } = task;
  return { content, customfields, note, projectId, sfcId, sprintId, taskId, tfsId };
};
try {
  const args = parseArgs(process.argv.slice(2), ["out"]);
  if (args["short-ids"] === void 0) {
    console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1Ashort-ids");
    console.error("\u7528\u6CD5: node getTbTask.js --short-ids <id1,id2,...> [--out]");
    console.error("\u793A\u4F8B: node getTbTask.js --short-ids LTNQ-19995");
    console.error("      node getTbTask.js --short-ids LTNQ-19995,LTNQ-19996");
    console.error(
      "      node getTbTask.js --short-ids LTNQ-19995 --out   # \u6309\u77ED\u7F16\u53F7\u5199\u5165 workflow/<shortId>/task.json\uFF0C\u4E00\u4EFB\u52A1\u4E00\u76EE\u5F55"
    );
    process.exit(1);
  }
  const shortIds = String(args["short-ids"]).split(",").map((s) => s.trim()).filter(Boolean);
  if (shortIds.length === 0) {
    console.error(`--short-ids \u4E0D\u80FD\u4E3A\u7A7A\uFF1A${args["short-ids"]}`);
    process.exit(1);
  }
  console.error(`shortIds : ${shortIds.join(", ")}`);
  const detail = await getTaskDetail(shortIds);
  const tasks = Array.isArray(detail?.result) ? detail.result : [];
  console.error(`\u547D\u4E2D\u4EFB\u52A1 : ${tasks.length}`);
  const picked = tasks.map(pickFields);
  const projectIds = [...new Set(picked.map((t) => t.projectId).filter(Boolean))];
  const sfcNameMap = {};
  for (const projectId of projectIds) {
    const sfcRes = await searchScenarioFieldConfig(projectId);
    for (const sfc of sfcRes?.result || []) {
      sfcNameMap[sfc.id] = sfc.name;
    }
  }
  const missing = /* @__PURE__ */ new Set();
  const result = picked.map((t) => {
    const sfcName = t.sfcId ? sfcNameMap[t.sfcId] : void 0;
    if (t.sfcId && sfcName === void 0) missing.add(t.sfcId);
    let link;
    try {
      link = buildTaskUrl(t.projectId || "", t.sprintId || "", t.taskId || "");
    } catch {
      link = null;
    }
    return { ...t, sfcName: sfcName ?? null, link };
  });
  if (missing.size) {
    console.error(`\u672A\u5339\u914D\u5230\u4EFB\u52A1\u7C7B\u578B\u7684 sfcId\uFF1A${[...missing].join(", ")}`);
  }
  if (args["out"]) {
    const outDir = resolveWorkflowRoot();
    const byNumber = new Map(
      tasks.map((raw, i) => [String(raw.uniqueId), result[i]])
    );
    for (const shortId of shortIds) {
      const num = shortId.split("-").pop();
      const item = byNumber.get(num);
      if (!item) {
        console.error(`\u672A\u547D\u4E2D ${shortId}\uFF0C\u8DF3\u8FC7\u5199\u6587\u4EF6`);
        continue;
      }
      const taskDir = resolve2(outDir, shortId);
      mkdirSync2(taskDir, { recursive: true });
      const file = resolve2(taskDir, "task.json");
      writeFileSync2(file, JSON.stringify(item, null, 2) + "\n", "utf8");
      console.error(`\u5DF2\u5199\u5165\uFF1A${file}`);
    }
  } else {
    console.log(JSON.stringify(result.length === 1 ? result[0] : result));
  }
} catch (err) {
  console.error(`\u9519\u8BEF\uFF1A${err.message}`);
  process.exit(1);
}
