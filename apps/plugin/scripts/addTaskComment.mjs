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
export {
  sendTaskComment
};
