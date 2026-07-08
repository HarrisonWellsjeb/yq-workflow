// src/scripts/updateDefectReason.ts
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

// ../../packages/teambition/src/updateTaskCustomfield.ts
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

// ../../packages/teambition/src/getRtfRender.ts
var DEFECT_REASON_CFID = "6752956d1e0a93ec36f426b1";

// ../../packages/teambition/src/createRtfToken.ts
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

// src/scripts/updateDefectReason.ts
var DEFECT_SFC_NAME = "\u7F3A\u9677";
var FIELD_TITLE = "\u7F3A\u9677\u539F\u56E0\u548C\u4FEE\u590D\u65B9\u6848";
var USAGE = "\u7528\u6CD5: node updateDefectReason.js --tb-id <\u77ED\u7F16\u53F7>\n\u793A\u4F8B: node updateDefectReason.js --tb-id LTNQ-19995\n\u8BF4\u660E: \u4EC5\u7F3A\u9677\u4EFB\u52A1\uFF1B\u8BFB workflow/<tb-id>/defect.md(markdown) \u5199\u56DE\u300C\u7F3A\u9677\u539F\u56E0\u548C\u4FEE\u590D\u65B9\u6848\u300Dcustomfield";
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
var readWorkflowJson = (tbId, name) => {
  const file = resolve2(resolveWorkflowRoot(), tbId, name);
  if (!existsSync4(file)) {
    throw new Error(`\u672A\u627E\u5230 ${file}\uFF0C\u8BF7\u786E\u8BA4 ${tbId} \u5DF2\u901A\u8FC7\u5BF9\u5E94\u6B65\u9AA4\u843D\u76D8`);
  }
  return JSON.parse(readFileSync3(file, "utf8"));
};
var readDefectMarkdown = (tbId) => {
  const defectFile = resolve2(resolveWorkflowRoot(), tbId, "defect.md");
  if (!existsSync4(defectFile)) {
    throw new Error(
      `\u672A\u627E\u5230 ${defectFile}\uFF0C\u8BF7\u5728 start\u300C\u5206\u6790\u4EE3\u7801\u300D\u9636\u6BB5\u5199\u5165\u7F3A\u9677\u539F\u56E0/\u4FEE\u590D\u65B9\u6848\uFF08markdown\uFF09`
    );
  }
  const markdown = readFileSync3(defectFile, "utf8").trim();
  if (!markdown) throw new Error(`${defectFile} \u5185\u5BB9\u4E3A\u7A7A`);
  return markdown;
};
var writeDefectReason = async (tbId) => {
  if (!tbId) throw new Error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A--tb-id");
  const task = readWorkflowJson(tbId, "task.json");
  if (task.sfcName !== DEFECT_SFC_NAME) {
    return {
      skipped: true,
      reason: `\u975E\u7F3A\u9677\u4EFB\u52A1\uFF08sfcName=${task.sfcName || "\u672A\u77E5"}\uFF09\uFF0C\u65E0\u9700\u66F4\u65B0\u7F3A\u9677\u539F\u56E0\u5B57\u6BB5\uFF0C\u8DF3\u8FC7`
    };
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
var main = (argv) => {
  const tbId = parseArgs(argv)["tb-id"];
  writeDefectReason(tbId).then((out) => {
    if (out.skipped) {
      console.error(out.reason);
      process.exit(0);
    }
    console.log(JSON.stringify(out.res));
  }).catch((err) => {
    console.error(`\u9519\u8BEF\uFF1A${err.message}`);
    if (/缺少必填参数：--tb-id/.test(err.message)) console.error(USAGE);
    process.exit(1);
  });
};
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
export {
  writeDefectReason
};
