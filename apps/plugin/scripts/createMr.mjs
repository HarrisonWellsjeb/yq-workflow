#!/usr/bin/env node

// src/scripts/createMr.ts
import { writeFileSync } from "node:fs";
import { dirname, resolve, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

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

// ../../packages/openapi/src/gitlab/createMergeRequest.ts
var createMergeRequest = async (projectId2, payload2) => {
  const { API_BASE: API_BASE2, TOKEN } = getGitlabConfig();
  const res = await fetch(`${API_BASE2}/projects/${projectId2}/merge_requests`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ ...payload2, squash: true })
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`\u521B\u5EFA MR \u5931\u8D25\uFF1A${res.status} ${res.statusText} - ${text}`);
  }
  return res.json();
};

// ../../packages/openapi/src/gitlab/mergeMembersCache.ts
var DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1e3;

// src/scripts/createMr.ts
var __dirname = dirname(fileURLToPath(import.meta.url));
var workflowRoot = resolve(__dirname, "..", "workflow");
var parseArgs = (argv, booleans = []) => {
  const args2 = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const key = argv[i].slice(2);
      if (booleans.includes(key)) {
        args2[key] = true;
      } else {
        args2[key] = argv[i + 1];
        i++;
      }
    }
  }
  return args2;
};
var git = (args2) => spawnSync("git", args2, { encoding: "utf8" });
var readBranchMeta = (tbId) => {
  const r = spawnSync("node", [join2(__dirname, "getBranchMeta.mjs"), "--tb-id", tbId], { encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`\u8BFB\u53D6\u5206\u652F\u5143\u4FE1\u606F\u5931\u8D25\uFF1A${r.stderr.trim()}`);
    process.exit(1);
  }
  return JSON.parse(r.stdout.trim());
};
var readLastCommit = () => {
  const subject2 = git(["log", "-1", "--pretty=%s"]).stdout.trim();
  const body2 = git(["log", "-1", "--pretty=%b"]).stdout.trim();
  return { subject: subject2, body: body2 };
};
var pick = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== void 0));
var saveMrMeta = (mr2, ticket) => {
  const meta2 = pick({
    web_url: mr2.web_url,
    iid: mr2.iid,
    source_branch: mr2.source_branch,
    target_branch: mr2.target_branch,
    title: mr2.title,
    assignee: mr2.assignee ? pick({ id: mr2.assignee.id, name: mr2.assignee.name, username: mr2.assignee.username }) : void 0
  });
  const metaPath = resolve(workflowRoot, ticket, "mr.json");
  writeFileSync(metaPath, JSON.stringify(meta2, null, 2) + "\n", "utf8");
  console.error(`\u5DF2\u5199\u5165 MR \u5143\u4FE1\u606F\uFF1A${metaPath}`);
  return meta2;
};
var args = parseArgs(process.argv.slice(2), ["no-push", "dry-run"]);
if (!args["assignee-id"]) {
  console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1Aassignee-id\uFF08\u7531 mr skill \u7ECF gitlabMergeMembers + \u7528\u6237\u9009\u62E9\u540E\u4F20\u5165\uFF09");
  console.error("\u7528\u6CD5: node createMr.mjs --assignee-id <n> --tb-id <shortId> [--title <t>] [--description <d>] [--no-push] [--dry-run]");
  console.error("\u793A\u4F8B: node createMr.mjs --assignee-id 29 --tb-id LTNQ-19978");
  process.exit(1);
}
if (!args["tb-id"]) {
  console.error("\u7F3A\u5C11\u5FC5\u586B\u53C2\u6570\uFF1A--tb-id <shortId>\uFF08\u4EFB\u52A1\u77ED\u7F16\u53F7\uFF0C\u5168\u7A0B\u4EE5\u6B64\u951A\u5B9A\u5206\u652F/MR/\u7559\u75D5\uFF09");
  console.error("\u7528\u6CD5: node createMr.mjs --assignee-id <n> --tb-id <shortId> [--title <t>] [--description <d>] [--no-push] [--dry-run]");
  console.error("\u793A\u4F8B: node createMr.mjs --assignee-id 29 --tb-id LTNQ-19978");
  process.exit(1);
}
var assigneeId = Number(args["assignee-id"]);
if (!Number.isFinite(assigneeId)) {
  console.error(`--assignee-id \u5FC5\u987B\u662F\u6570\u5B57\uFF1A${args["assignee-id"]}`);
  process.exit(1);
}
var noPush = args["no-push"] === true;
var dryRun = args["dry-run"] === true;
var meta = readBranchMeta(args["tb-id"]);
var sourceBranch = meta.branch;
var targetBranch = meta.targetBranch;
var { subject, body } = readLastCommit();
var title = typeof args["title"] === "string" ? args["title"] : subject;
var description = typeof args["description"] === "string" ? args["description"] : body;
console.error(`source-branch : ${sourceBranch}`);
console.error(`target-branch : ${targetBranch}`);
console.error(`assignee-id   : ${assigneeId}`);
console.error(`title         : ${title}`);
if (description) console.error(`description   : ${description ? "(\u4ECE commit body)" : ""}`);
console.error(`push          : ${noPush ? "\u8DF3\u8FC7\uFF08--no-push\uFF09" : "\u662F"}`);
if (dryRun) {
  console.error("\uFF08--dry-run\uFF0C\u672A\u6267\u884C push / \u521B\u5EFA MR / \u843D\u76D8\uFF09");
  process.exit(0);
}
if (!noPush) {
  const r = spawnSync("git", ["push", "origin", sourceBranch], { stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`git push \u5931\u8D25\uFF08git exit ${r.status}\uFF09`);
    process.exit(1);
  }
}
var projectId = resolveGitlabProjectId();
console.error(`projectId     : ${projectId}`);
var payload = {
  source_branch: sourceBranch,
  target_branch: targetBranch,
  title,
  assignee_id: assigneeId
};
if (description) {
  payload.description = description;
}
console.error("\u521B\u5EFA MR \u4E2D...");
var mr = await createMergeRequest(projectId, payload);
saveMrMeta(mr, meta.ticket);
console.log(JSON.stringify(mr));
