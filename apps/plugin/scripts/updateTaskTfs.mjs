// src/scripts/updateTaskTfs.ts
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

// ../../packages/openapi/src/gitlab/mergeMembersCache.ts
var DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1e3;

// src/scripts/updateTaskTfs.ts
var __dirname = dirname(fileURLToPath(import.meta.url));
var USAGE = "\u7528\u6CD5: node updateTaskTfs.mjs --status <\u72B6\u6001\u540D> --tb-id <\u77ED\u7F16\u53F7> [--note <\u6D41\u8F6C\u8BF4\u660E>]\n      node updateTaskTfs.mjs --status <\u72B6\u6001\u540D> --task-id <\u957Fid>\n      node updateTaskTfs.mjs --tb-id <\u77ED\u7F16\u53F7> --list   # \u5217\u51FA\u53EF\u7528\u6D41\u7A0B\u8282\u70B9\n\u793A\u4F8B: node updateTaskTfs.mjs --status \u963B\u585E --tb-id LTNQ-19995";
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
var resolveTaskId = async (taskIdArg, tbId) => {
  if (taskIdArg) return taskIdArg;
  if (!tbId) throw new Error("\u5FC5\u987B\u63D0\u4F9B --tb-id \u6216 --task-id \u4E4B\u4E00");
  const taskId = readWorkflowJson(tbId, "task.json").taskId;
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
var main = (argv) => {
  const args = parseArgs(argv, ["list"]);
  const opts = {
    status: args["status"],
    tbId: args["tb-id"],
    taskId: args["task-id"],
    note: args["note"],
    list: args.list === true
  };
  if (!opts.status && !opts.list) {
    console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A--status");
    console.error(USAGE);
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
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
export {
  changeTaskStatus
};
