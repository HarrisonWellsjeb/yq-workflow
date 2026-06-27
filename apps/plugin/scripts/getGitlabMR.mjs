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

// ../../packages/openapi/src/gitlab/getMergeRequest.ts
var getMergeRequest = async (projectId, mrIid) => {
  const { API_BASE: API_BASE2, TOKEN } = getGitlabConfig();
  const res = await fetch(`${API_BASE2}/projects/${projectId}/merge_requests/${mrIid}`, {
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

// ../../packages/openapi/src/gitlab/mergeMembersCache.ts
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
    console.error("\u7528\u6CD5: node getGitlabMR.mjs --mr-iid <iid>");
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
