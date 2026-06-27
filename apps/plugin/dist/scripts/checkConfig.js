#!/usr/bin/env node

// src/scripts/checkConfig.ts
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// ../../packages/teambition/src/config.ts
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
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
function getTeambitionCredentials() {
  const tb = secrets().teambition ?? {};
  return {
    APP_ID: String(tb.APP_ID ?? ""),
    APP_SECRET: String(tb.APP_SECRET ?? ""),
    ORG_ID: String(tb.ORG_ID ?? ""),
    OPERATOR_ID: String(tb.OPERATOR_ID ?? "")
  };
}

// ../../packages/teambition/src/token.ts
var REFRESH_LEAD_MS = 60 * 1e3;

// ../../packages/gitlab/src/config.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";
var DEFAULT_API_BASE = "http://10.0.0.110/api/v4";
var HOME_FILE2 = () => join2(homedir2(), ".yq-workflow", "secrets.json");
var ENV_FILE2 = () => process.env.YQ_WORKFLOW_CONFIG || process.env.GW_CONFIG;
function readRaw2() {
  const candidates = [ENV_FILE2(), HOME_FILE2()].filter(Boolean);
  for (const f of candidates) {
    if (!existsSync2(f)) continue;
    try {
      const raw = JSON.parse(readFileSync2(f, "utf8"));
      if (raw && typeof raw === "object") return raw;
    } catch {
      continue;
    }
  }
  return null;
}
var cached2;
function secrets2() {
  if (cached2 === void 0) cached2 = readRaw2();
  return cached2 ?? {};
}
function getGitlabCredentials() {
  const gl = secrets2().gitlab ?? {};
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

// ../../packages/gitlab/src/mergeMembersCache.ts
var DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1e3;

// src/scripts/checkConfig.ts
var __dirname = dirname(fileURLToPath(import.meta.url));
var PLUGIN_ROOT = dirname(__dirname);
var SECRETS_FILE = "~/.yq-workflow/secrets.json";
var REQUIRED = [
  { section: "teambition", key: "APP_ID", desc: "Teambition \u5F00\u653E\u5E73\u53F0 \u5E94\u7528 ID\uFF08appId\uFF09" },
  {
    section: "teambition",
    key: "APP_SECRET",
    desc: "Teambition \u5F00\u653E\u5E73\u53F0 \u5E94\u7528\u5BC6\u94A5\uFF08appSecret\uFF0C\u673A\u5BC6\uFF09"
  },
  { section: "teambition", key: "ORG_ID", desc: "Teambition \u7EC4\u7EC7 ID\uFF08orgId\uFF09" },
  { section: "teambition", key: "OPERATOR_ID", desc: "\u9ED8\u8BA4\u64CD\u4F5C\u8005\uFF08\u5F53\u524D\u7528\u6237\uFF09\u8D26\u53F7 ID" },
  { section: "gitlab", key: "TOKEN", desc: "GitLab \u4E2A\u4EBA\u8BBF\u95EE\u4EE4\u724C\uFF08Personal Access Token\uFF09" }
];
function findMissing(secrets3) {
  return REQUIRED.filter((f) => !(secrets3[f.section] || {})[f.key]);
}
function evaluateConfig() {
  const secrets3 = {
    teambition: getTeambitionCredentials(),
    gitlab: getGitlabConfig()
  };
  const missing = findMissing(secrets3);
  return { ready: missing.length === 0, missing };
}
function buildGuidance(result) {
  if (result.ready) return null;
  if (result.missing.length === 0) return null;
  const list = result.missing.map((f) => `- ${f.section}.${f.key}\uFF08${f.desc}\uFF09`).join("\n");
  return `\u63D2\u4EF6\u672C\u5730\u51ED\u8BC1\u5C1A\u672A\u914D\u7F6E\u5B8C\u6574\uFF0C\u7F3A\u5931\u9879\uFF1A
${list}

\u8BF7\u7528\u5BF9\u8BDD\u65B9\u5F0F\u9010\u9879\u8BE2\u95EE\u7528\u6237\u63D0\u4F9B\u4E0A\u8FF0\u51ED\u8BC1\uFF08\u8BF4\u660E\u6BCF\u9879\u7528\u9014\uFF09\uFF0C\u6536\u96C6\u9F50\u540E\u5199\u5165\uFF1A
${SECRETS_FILE}
\u7ED3\u6784\u793A\u4F8B\uFF1A
{
  "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },
  "gitlab": { "API_BASE": "http://10.0.0.110/api/v4", "TOKEN": "" }
}
\uFF08\u8BE5\u6587\u4EF6\u4F4D\u4E8E\u7528\u6237\u4E3B\u76EE\u5F55\uFF0C\u4EC5\u5B58\u672C\u5730\u3002\uFF09\u586B\u5199\u5B8C\u6210\u540E\u6B64\u63D0\u793A\u4E0D\u518D\u51FA\u73B0\u3002`;
}
function hookMode() {
  const guidance = buildGuidance(evaluateConfig());
  if (!guidance) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: guidance
      }
    })
  );
}
function manualMode() {
  const { missing } = evaluateConfig();
  if (missing.length === 0) {
    console.log("\u2713 \u672C\u5730\u51ED\u8BC1\u914D\u7F6E\u9F50\u5168");
    return;
  }
  console.log(`\u4EE5\u4E0B\u51ED\u8BC1\u5C1A\u672A\u914D\u7F6E\uFF08\u7F16\u8F91 ${SECRETS_FILE}\uFF09\uFF1A`);
  for (const f of missing) {
    console.log(`  - ${f.section}.${f.key}\uFF1A${f.desc}`);
  }
}
var entry = process.argv[1];
var isMain = typeof entry === "string" && import.meta.url === pathToFileURL(entry).href;
if (isMain) {
  const isHook = process.argv.includes("--hook");
  if (isHook) hookMode();
  else manualMode();
}
export {
  PLUGIN_ROOT,
  buildGuidance,
  evaluateConfig
};
