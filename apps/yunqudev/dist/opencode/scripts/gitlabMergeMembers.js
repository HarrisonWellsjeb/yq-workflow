// src/scripts/gitlabMergeMembers.ts
import { dirname as dirname3, join as join3 } from "node:path";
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

// ../../packages/gitlab/src/getMergeMembers.ts
var getMergeMembers = async (projectId) => {
  const { API_BASE, TOKEN } = getGitlabConfig();
  const res = await fetch(`${API_BASE}/projects/${projectId}/members/all`, {
    method: "GET",
    headers: { Authorization: `Bearer ${TOKEN}` }
  });
  if (!res.ok) {
    throw new Error(`\u8BF7\u6C42\u5931\u8D25\uFF1A${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  return data.filter((u) => u.state === "active" && (u.access_level ?? 0) >= 40).map(({ id, name, username }) => ({ id, name, username }));
};

// ../../packages/gitlab/src/mergeMembersCache.ts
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

// src/utils/projectRoot.ts
import { existsSync as existsSync3 } from "node:fs";
import { dirname as dirname2, resolve, join as join2 } from "node:path";
function resolveProjectRoot(start = process.cwd()) {
  let dir = resolve(start);
  for (; ; ) {
    if (existsSync3(join2(dir, ".git"))) return dir;
    const parent = dirname2(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}
function resolveCacheDir(start = process.cwd()) {
  return join2(resolveProjectRoot(start), ".yunqudev", "cache");
}

// src/scripts/gitlabMergeMembers.ts
var __dirname = dirname3(fileURLToPath(import.meta.url));
try {
  const r = spawnSync("node", [join3(__dirname, "getGitlabProjectId.js")], { encoding: "utf8" });
  if (r.status !== 0) {
    console.error(`\u83B7\u53D6 project_id \u5931\u8D25\uFF1A${r.stderr.trim()}`);
    process.exit(1);
  }
  const projectId = r.stdout.trim();
  console.error(`projectId : ${projectId}`);
  const cache = createMergeMembersCache({
    cacheFile: join3(resolveCacheDir(), "gitlab", "merge-members.json")
  });
  const force = process.argv.includes("--refresh");
  const { members, source } = await cache.get(projectId, { force });
  console.error(`\u6210\u5458\u6765\u6E90 : ${source}${force ? "\uFF08--refresh \u5F3A\u5236\u56DE\u6E90\uFF09" : ""}`);
  console.log(JSON.stringify(members));
} catch (err) {
  console.error(`\u9519\u8BEF\uFF1A${err.message}`);
  process.exit(1);
}
