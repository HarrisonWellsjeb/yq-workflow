// src/scripts/createGitlabMR.ts
import { dirname, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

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

// ../../packages/openapi/src/teambition/token.ts
var REFRESH_LEAD_MS = 60 * 1e3;

// ../../packages/openapi/src/gitlab/config.ts
var DEFAULT_API_BASE = "http://10.0.0.110/api/v4";
function getGitlabConfig() {
  const { gitlab } = loadSecrets().secrets;
  return {
    API_BASE: gitlab.API_BASE || DEFAULT_API_BASE,
    TOKEN: gitlab.TOKEN
  };
}

// ../../packages/openapi/src/gitlab/createMergeRequest.ts
var createMergeRequest = async (projectId, payload) => {
  const { API_BASE: API_BASE2, TOKEN } = getGitlabConfig();
  const res = await fetch(`${API_BASE2}/projects/${projectId}/merge_requests`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ ...payload, squash: true })
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`\u521B\u5EFA MR \u5931\u8D25\uFF1A${res.status} ${res.statusText} - ${text}`);
  }
  return res.json();
};

// ../../packages/openapi/src/gitlab/mergeMembersCache.ts
var DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1e3;

// src/scripts/createGitlabMR.ts
var __dirname = dirname(fileURLToPath(import.meta.url));
var parseArgs = (argv) => {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      args[argv[i].slice(2)] = argv[i + 1];
      i++;
    }
  }
  return args;
};
try {
  const args = parseArgs(process.argv.slice(2));
  const required = ["source-branch", "target-branch", "title", "assignee-id"];
  const missing = required.filter((k) => args[k] === void 0);
  if (missing.length) {
    console.error(`\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A${missing.join(", ")}`);
    console.error(
      "\u7528\u6CD5: node createGitlabMR.mjs --source-branch <b> --target-branch <b> --title <t> --assignee-id <n> [--description <d>]"
    );
    process.exit(1);
  }
  const assigneeId = Number(args["assignee-id"]);
  if (!Number.isFinite(assigneeId)) {
    console.error(`--assignee-id \u5FC5\u987B\u662F\u6570\u5B57\uFF1A${args["assignee-id"]}`);
    process.exit(1);
  }
  const payload = {
    source_branch: args["source-branch"],
    target_branch: args["target-branch"],
    title: args["title"],
    assignee_id: assigneeId
  };
  if (args["description"] !== void 0) {
    payload.description = args["description"];
  }
  const idRes = spawnSync("node", [join2(__dirname, "getGitlabProjectId.mjs")], { encoding: "utf8" });
  if (idRes.status !== 0) {
    console.error(`\u83B7\u53D6 project_id \u5931\u8D25\uFF1A${idRes.stderr.trim()}`);
    process.exit(1);
  }
  const projectId = idRes.stdout.trim();
  console.error(`projectId : ${projectId}`);
  console.error("\u521B\u5EFA MR \u4E2D...");
  const mr = await createMergeRequest(projectId, payload);
  console.log(JSON.stringify(mr));
} catch (err) {
  console.error(`\u9519\u8BEF\uFF1A${err.message}`);
  process.exit(1);
}
