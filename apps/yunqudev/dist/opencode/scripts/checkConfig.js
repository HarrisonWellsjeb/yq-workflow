#!/usr/bin/env node

// src/scripts/checkConfig.ts
import { pathToFileURL } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
function readTokenFile() {
  const f = join(homedir(), ".yq-workflow", "user-token.json");
  if (!existsSync(f)) return null;
  try {
    return JSON.parse(readFileSync(f, "utf8"));
  } catch {
    return null;
  }
}
function evaluateConfig() {
  const missing = [];
  const token = readTokenFile();
  if (!token?.teambition || !token.teambition.userId) {
    missing.push({
      section: "teambition",
      key: "user-token",
      desc: "\u672A\u767B\u5F55 Teambition\u3002\u8BF7\u8C03 yunqudev_login \u5DE5\u5177\u767B\u5F55\u3002"
    });
  }
  if (!token?.gitlab || !token.gitlab.accessToken) {
    missing.push({
      section: "gitlab",
      key: "accessToken",
      desc: "\u672A\u767B\u5F55 GitLab\u3002\u8BF7\u8C03 yunqudev_login_gitlab \u5DE5\u5177\u767B\u5F55\u3002"
    });
  }
  if (!process.env.TB_BROKER_URL) {
    missing.push({
      section: "env",
      key: "TB_BROKER_URL",
      desc: "OAuth Server \u5730\u5740\uFF08\u5982 http://10.0.0.119:3001\uFF09\uFF0C\u7528\u4E8E token \u5151\u6362/\u5237\u65B0"
    });
  }
  return { ready: missing.length === 0, missing };
}
function buildGuidance(result) {
  if (result.ready) return null;
  if (result.missing.length === 0) return null;
  const list = result.missing.map((f) => `- ${f.section}.${f.key}\uFF08${f.desc}\uFF09`).join("\n");
  return `\u63D2\u4EF6\u672C\u5730\u51ED\u8BC1\u5C1A\u672A\u914D\u7F6E\u5B8C\u6574\uFF0C\u7F3A\u5931\u9879\uFF1A
${list}

\u8BF7\u8C03\u5BF9\u5E94\u7684\u767B\u5F55\u5DE5\u5177\u5B8C\u6210\u8BA4\u8BC1\uFF08\u4F1A\u81EA\u52A8\u6253\u5F00\u6D4F\u89C8\u5668\uFF09\u3002`;
}
function manualMode() {
  const { missing } = evaluateConfig();
  if (missing.length === 0) {
    console.log("\u2713 \u672C\u5730\u51ED\u8BC1\u914D\u7F6E\u9F50\u5168");
    return;
  }
  console.log("\u4EE5\u4E0B\u51ED\u8BC1\u5C1A\u672A\u914D\u7F6E\uFF1A");
  for (const f of missing) {
    console.log(`  - ${f.section}.${f.key}\uFF1A${f.desc}`);
  }
}
var entry = process.argv[1];
var isMain = typeof entry === "string" && import.meta.url === pathToFileURL(entry).href;
if (isMain) {
  manualMode();
}
export {
  buildGuidance,
  evaluateConfig
};
