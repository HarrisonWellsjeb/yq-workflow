#!/usr/bin/env node

// src/scripts/login-gitlab.ts
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
var GITLAB_API_BASE = "http://10.0.0.110";
var GITLAB_APP_ID = "3cde4dd61a20e43f3a6692155c80a8b5b54ac298d8cf7ab341c180ed906b78eb";
var FIXED_PORT = 8765;
var TOKEN_FILE = () => join(homedir(), ".yq-workflow", "user-token.json");
function getBrokerUrl() {
  const url = process.env.TB_BROKER_URL;
  if (!url)
    throw new Error("\u7F3A\u5C11 TB_BROKER_URL \u73AF\u5883\u53D8\u91CF\uFF08OAuth Server \u5730\u5740\uFF0C\u5982 http://10.0.0.119:3001\uFF09");
  return url;
}
function openBrowser(url) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    spawn(cmd, [url], { detached: true, stdio: "ignore" }).unref();
  } catch {
    console.error(`\u65E0\u6CD5\u81EA\u52A8\u6253\u5F00\u6D4F\u89C8\u5668\uFF0C\u8BF7\u624B\u52A8\u8BBF\u95EE\uFF1A
${url}`);
  }
}
function readExisting() {
  const f = TOKEN_FILE();
  if (!existsSync(f)) return {};
  try {
    return JSON.parse(readFileSync(f, "utf8"));
  } catch {
    return {};
  }
}
async function main() {
  const brokerUrl = getBrokerUrl();
  const redirectUri = `http://127.0.0.1:${FIXED_PORT}/callback`;
  const code = await new Promise((resolve, reject) => {
    const server = createServer((req, res2) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname !== "/callback") {
        res2.writeHead(404);
        res2.end("not found");
        return;
      }
      const authCode = url.searchParams.get("code");
      if (!authCode) {
        res2.writeHead(400);
        res2.end("missing code");
        return;
      }
      res2.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res2.end("<html><body><h1>GitLab \u767B\u5F55\u6210\u529F\uFF0C\u53EF\u5173\u95ED\u6B64\u9875\u9762</h1></body></html>");
      server.close();
      resolve(authCode);
    });
    server.on("error", reject);
    server.listen(FIXED_PORT, "127.0.0.1", () => {
      const params = new URLSearchParams({
        client_id: GITLAB_APP_ID,
        redirect_uri: redirectUri,
        response_type: "code"
      });
      const authUrl = `${GITLAB_API_BASE}/oauth/authorize?${params.toString()}`;
      console.error(`GitLab Authorize URL: ${authUrl}`);
      openBrowser(authUrl);
      console.error("\u6D4F\u89C8\u5668\u5DF2\u6253\u5F00\uFF0C\u8BF7\u5728\u6D4F\u89C8\u5668\u4E2D\u5B8C\u6210 GitLab \u767B\u5F55...");
    });
  });
  console.error("\u6536\u5230\u6388\u6743\u7801\uFF0C\u6B63\u5728\u6362\u53D6 access_token...");
  const res = await fetch(`${brokerUrl}/auth/gitlab/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, redirectUri })
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`\u6362\u53D6 GitLab access_token \u5931\u8D25\uFF1A${res.status} ${res.statusText} - ${text}`);
  }
  const { accessToken, refreshToken, expiresIn } = await res.json();
  const existing = readExisting();
  existing.gitlab = {
    accessToken,
    refreshToken,
    apiBase: GITLAB_API_BASE,
    expireAt: Date.now() + expiresIn * 1e3
  };
  const f = TOKEN_FILE();
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(existing, null, 2) + "\n", "utf8");
  console.error("GitLab \u767B\u5F55\u6210\u529F\uFF01");
}
main().catch((err) => {
  console.error(`\u9519\u8BEF\uFF1A${err.message}`);
  process.exit(1);
});
