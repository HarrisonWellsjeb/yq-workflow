// src/scripts/createGitlabMR.ts
import { dirname, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// ../../packages/gitlab/src/config.ts
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var DEFAULT_API_BASE = "http://10.0.0.110/api/v4";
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
function getGitlabCredentials() {
  const gl = secrets().gitlab ?? {};
  return {
    TOKEN: String(gl.TOKEN ?? ""),
    API_BASE: gl.API_BASE ? String(gl.API_BASE) : void 0,
    webhookSecret: gl.webhookSecret ? String(gl.webhookSecret) : void 0
  };
}
function getGitlabConfig() {
  const gl = getGitlabCredentials();
  return {
    API_BASE: gl.API_BASE || DEFAULT_API_BASE,
    TOKEN: gl.TOKEN
  };
}

// ../../packages/gitlab/src/createMergeRequest.ts
var createMergeRequest = async (projectId, payload) => {
  const { API_BASE, TOKEN } = getGitlabConfig();
  const res = await fetch(`${API_BASE}/projects/${projectId}/merge_requests`, {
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

// ../../packages/gitlab/src/mergeMembersCache.ts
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
