// src/scripts/getTbTask.ts
import { writeFileSync, mkdirSync } from "node:fs";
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
  const now = Date.now();
  if (cachedToken && now < expireAt - REFRESH_LEAD_MS) {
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

// ../../packages/openapi/src/teambition/getTaskDetail.ts
var getTaskDetail = async (shortIds) => {
  const ids = Array.isArray(shortIds) ? shortIds : [shortIds];
  if (ids.length === 0) {
    throw new Error("shortIds \u4E0D\u80FD\u4E3A\u7A7A");
  }
  return request(`/v3/task/query?shortIds=${ids.join(",")}`);
};

// ../../packages/openapi/src/teambition/searchScenarioFieldConfig.ts
var searchScenarioFieldConfig = async (projectId) => {
  if (!projectId) {
    throw new Error("projectId \u4E0D\u80FD\u4E3A\u7A7A");
  }
  return request(`/v3/project/${projectId}/scenariofieldconfig/search`);
};

// ../../packages/openapi/src/gitlab/mergeMembersCache.ts
var DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1e3;

// src/utils/buildTaskUrl.ts
var buildTaskUrl = (projectId, sprintId, taskId) => {
  if (!projectId || !sprintId || !taskId) {
    throw new Error("projectId\u3001sprintId\u3001taskId \u90FD\u4E0D\u80FD\u4E3A\u7A7A");
  }
  return `https://www.teambition.com/project/${projectId}/sprint/section/${sprintId}/task/${taskId}`;
};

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
    console.error("\u7528\u6CD5: node getTbTask.mjs --short-ids <id1,id2,...> [--out]");
    console.error("\u793A\u4F8B: node getTbTask.mjs --short-ids LTNQ-19995");
    console.error("      node getTbTask.mjs --short-ids LTNQ-19995,LTNQ-19996");
    console.error("      node getTbTask.mjs --short-ids LTNQ-19995 --out   # \u6309\u77ED\u7F16\u53F7\u5199\u5165 workflow/<shortId>/task.json\uFF0C\u4E00\u4EFB\u52A1\u4E00\u76EE\u5F55");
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
    let link = null;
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
    const outDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "workflow");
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
      const taskDir = resolve(outDir, shortId);
      mkdirSync(taskDir, { recursive: true });
      const file = resolve(taskDir, "task.json");
      writeFileSync(file, JSON.stringify(item, null, 2) + "\n", "utf8");
      console.error(`\u5DF2\u5199\u5165\uFF1A${file}`);
    }
  } else {
    console.log(JSON.stringify(result.length === 1 ? result[0] : result));
  }
} catch (err) {
  console.error(`\u9519\u8BEF\uFF1A${err.message}`);
  process.exit(1);
}
