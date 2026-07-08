// src/utils/getGitlabProjectId.ts
import { execSync } from "node:child_process";
var resolveGitlabProjectId = () => {
  const url = execSync("git remote get-url origin", { encoding: "utf8" }).trim();
  const matched = url.match(/^(?:https?:\/\/|git@)[^/:]+[/:](.+?)(?:\.git)?$/);
  if (!matched?.[1]) {
    throw new Error(`\u65E0\u6CD5\u4ECE\u8FDC\u7A0B\u5730\u5740\u89E3\u6790\u9879\u76EE\u8DEF\u5F84:${url}`);
  }
  return encodeURIComponent(matched[1]);
};

// ../../packages/gitlab/src/config.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var DEFAULT_API_BASE = "http://10.0.0.110/api/v4";
var HOME_DIR = () => join(homedir(), ".yq-workflow");
var ENV_FILE = () => process.env.YQ_WORKFLOW_CONFIG || process.env.GW_CONFIG;
function readRaw() {
  const candidates = [
    ENV_FILE(),
    join(HOME_DIR(), "user-token.json"),
    join(HOME_DIR(), "secrets.json")
  ].filter(Boolean);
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
var REFRESH_LEAD_MS = 60 * 1e3;
async function getGitlabConfig() {
  const raw = secrets();
  const gl = raw.gitlab ?? {};
  const accessToken = String(gl.TOKEN ?? gl.token ?? gl.accessToken ?? "");
  const apiBase = gl.API_BASE ? String(gl.API_BASE) : gl.apiBase ? String(gl.apiBase) : DEFAULT_API_BASE;
  const refreshToken = gl.refreshToken ? String(gl.refreshToken) : "";
  const expireAt = gl.expireAt ? Number(gl.expireAt) : 0;
  const brokerUrl = raw.brokerUrl ? String(raw.brokerUrl) : "";
  if (refreshToken && expireAt && Date.now() >= expireAt - REFRESH_LEAD_MS) {
    if (!brokerUrl) {
      return { API_BASE: apiBase, TOKEN: accessToken };
    }
    try {
      const res = await fetch(`${brokerUrl}/auth/gitlab/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          refreshToken,
          redirectUri: "http://127.0.0.1:8765/callback"
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.accessToken) {
          const updated = {
            ...raw,
            gitlab: {
              ...gl,
              accessToken: data.accessToken,
              expireAt: Date.now() + (data.expiresIn ?? 7200) * 1e3
            }
          };
          cached = updated;
          const f = join(homedir(), ".yq-workflow", "user-token.json");
          if (existsSync(f)) {
            writeFileSync(f, JSON.stringify(updated, null, 2) + "\n", "utf8");
          }
          return { API_BASE: apiBase, TOKEN: data.accessToken };
        }
      }
    } catch {
    }
  }
  return { API_BASE: apiBase, TOKEN: accessToken };
}

// ../../packages/gitlab/src/getMergeRequest.ts
var getMergeRequest = async (projectId, mrIid) => {
  const { API_BASE, TOKEN } = await getGitlabConfig();
  const res = await fetch(`${API_BASE}/projects/${projectId}/merge_requests/${mrIid}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${TOKEN}` }
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`\u67E5\u8BE2 MR \u4FE1\u606F\u5931\u8D25\uFF1A${res.status} ${res.statusText} - ${text}`);
  }
  const data = await res.json();
  const { state, title, target_branch, source_branch } = data;
  return { state, title, target_branch, source_branch };
};

// ../../packages/gitlab/src/mergeMembersCache.ts
var DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1e3;

// src/scripts/getGitlabMR.ts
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
  if (args["mr-iid"] === void 0) {
    console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1Amr-iid");
    console.error("\u7528\u6CD5: node getGitlabMR.js --mr-iid <iid>");
    process.exit(1);
  }
  const mrIid = Number(args["mr-iid"]);
  if (!Number.isFinite(mrIid)) {
    console.error(`--mr-iid \u5FC5\u987B\u662F\u6570\u5B57\uFF1A${args["mr-iid"]}`);
    process.exit(1);
  }
  const projectId = resolveGitlabProjectId();
  console.error(`projectId : ${projectId}`);
  console.error(`mrIid : ${mrIid}`);
  const mr = await getMergeRequest(projectId, mrIid);
  console.log(JSON.stringify(mr));
} catch (err) {
  console.error(`\u9519\u8BEF\uFF1A${err.message}`);
  process.exit(1);
}
