// src/scripts/updateDefectReason.ts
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

// src/scripts/updateDefectReason.ts
var __dirname = dirname(fileURLToPath(import.meta.url));
var DEFECT_SFC_NAME = "\u7F3A\u9677";
var FIELD_TITLE = "\u7F3A\u9677\u539F\u56E0\u548C\u4FEE\u590D\u65B9\u6848";
var USAGE = "\u7528\u6CD5: node updateDefectReason.mjs --tb-id <\u77ED\u7F16\u53F7>\n\u793A\u4F8B: node updateDefectReason.mjs --tb-id LTNQ-19995\n\u8BF4\u660E: \u4EC5\u7F3A\u9677\u4EFB\u52A1\uFF1B\u8BFB workflow/<tb-id>/defect.md(markdown) \u5199\u56DE\u300C\u7F3A\u9677\u539F\u56E0\u548C\u4FEE\u590D\u65B9\u6848\u300Dcustomfield";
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
  const file = resolve(__dirname, "..", "workflow", tbId, name);
  if (!existsSync2(file)) {
    throw new Error(`\u672A\u627E\u5230 ${file}\uFF0C\u8BF7\u786E\u8BA4 ${tbId} \u5DF2\u901A\u8FC7\u5BF9\u5E94\u6B65\u9AA4\u843D\u76D8`);
  }
  return JSON.parse(readFileSync2(file, "utf8"));
};
var readDefectMarkdown = (tbId) => {
  const defectFile = resolve(__dirname, "..", "workflow", tbId, "defect.md");
  if (!existsSync2(defectFile)) {
    throw new Error(`\u672A\u627E\u5230 ${defectFile}\uFF0C\u8BF7\u5728 start\u300C\u5206\u6790\u4EE3\u7801\u300D\u9636\u6BB5\u5199\u5165\u7F3A\u9677\u539F\u56E0/\u4FEE\u590D\u65B9\u6848\uFF08markdown\uFF09`);
  }
  const markdown = readFileSync2(defectFile, "utf8").trim();
  if (!markdown) throw new Error(`${defectFile} \u5185\u5BB9\u4E3A\u7A7A`);
  return markdown;
};
var writeDefectReason = async (tbId) => {
  if (!tbId) throw new Error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A--tb-id");
  const task = readWorkflowJson(tbId, "task.json");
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
