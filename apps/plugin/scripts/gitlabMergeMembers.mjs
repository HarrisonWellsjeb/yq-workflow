// src/scripts/gitlabMergeMembers.ts
import { dirname as dirname2, join as join2 } from "node:path";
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

// ../../packages/openapi/src/gitlab/getMergeMembers.ts
var getMergeMembers = async (projectId) => {
  const { API_BASE: API_BASE2, TOKEN } = getGitlabConfig();
  const res = await fetch(`${API_BASE2}/projects/${projectId}/members/all`, {
    method: "GET",
    headers: { Authorization: `Bearer ${TOKEN}` }
  });
  if (!res.ok) {
    throw new Error(`\u8BF7\u6C42\u5931\u8D25\uFF1A${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  return data.filter((u) => u.state === "active" && (u.access_level ?? 0) >= 40).map(({ id, name, username }) => ({ id, name, username }));
};

// ../../packages/openapi/src/gitlab/mergeMembersCache.ts
import { existsSync as existsSync2, readFileSync as readFileSync2, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
var DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
function createMergeMembersCache(opts) {
  const { cacheFile, ttlMs = DEFAULT_TTL_MS } = opts;
  function readAll() {
    if (!existsSync2(cacheFile)) return {};
    try {
      return JSON.parse(readFileSync2(cacheFile, "utf8"));
    } catch {
      return {};
    }
  }
  function writeAll(data) {
    mkdirSync(dirname(cacheFile), { recursive: true });
    const tmp = `${cacheFile}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    renameSync(tmp, cacheFile);
  }
  function isFresh(entry) {
    if (!entry || typeof entry.fetchedAt !== "string") return false;
    const ts = Date.parse(entry.fetchedAt);
    if (Number.isNaN(ts)) return false;
    return Date.now() - ts < ttlMs;
  }
  return {
    async get(projectId, { force = false, fetcher = getMergeMembers } = {}) {
      const all = readAll();
      const entry = all[projectId];
      if (!force && isFresh(entry)) {
        return { members: entry.members, source: "cache" };
      }
      try {
        const members = await fetcher(projectId);
        all[projectId] = { fetchedAt: (/* @__PURE__ */ new Date()).toISOString(), members };
        try {
          writeAll(all);
        } catch {
        }
        return { members, source: "fresh" };
      } catch (err) {
        if (entry && Array.isArray(entry.members)) {
          return { members: entry.members, source: "stale-fallback" };
        }
        throw err;
      }
    }
  };
}

// src/scripts/gitlabMergeMembers.ts
var __dirname = dirname2(fileURLToPath(import.meta.url));
var PLUGIN_ROOT = join2(__dirname, "..");
try {
  const r = spawnSync("node", [join2(__dirname, "getGitlabProjectId.mjs")], { encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`\u83B7\u53D6 project_id \u5931\u8D25\uFF1A${r.stderr.trim()}`);
    process.exit(1);
  }
  const projectId = r.stdout.trim();
  console.error(`projectId : ${projectId}`);
  const cache = createMergeMembersCache({
    cacheFile: join2(PLUGIN_ROOT, "cache", "gitlab", "merge-members.json")
  });
  const force = process.argv.includes("--refresh");
  const { members, source } = await cache.get(projectId, { force });
  console.error(`\u6210\u5458\u6765\u6E90 : ${source}${force ? "\uFF08--refresh \u5F3A\u5236\u56DE\u6E90\uFF09" : ""}`);
  console.log(JSON.stringify(members));
} catch (err) {
  console.error(`\u9519\u8BEF\uFF1A${err.message}`);
  process.exit(1);
}
