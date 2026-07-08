#!/usr/bin/env node

// src/scripts/login.ts
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";

// ../../packages/teambition/src/userToken.ts
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var TOKEN_FILE = () => join(homedir(), ".yq-workflow", "user-token.json");
function saveUserToken(token) {
  const f = TOKEN_FILE();
  writeFileSync(f, JSON.stringify(token, null, 2) + "\n", "utf8");
  try {
    chmodSync(f, 384);
  } catch {
  }
}

// ../../packages/teambition/src/token.ts
var REFRESH_LEAD_MS = 60 * 1e3;

// ../../packages/teambition/src/request.ts
var REFRESH_LEAD_MS2 = 60 * 1e3;

// src/scripts/login.ts
var API_BASE2 = "https://open.teambition.com/api";
function getAppId() {
  const secretsFile = join2(homedir2(), ".yq-workflow", "secrets.json");
  if (existsSync2(secretsFile)) {
    try {
      const raw = JSON.parse(readFileSync2(secretsFile, "utf8"));
      if (raw.teambition?.APP_ID) return raw.teambition.APP_ID;
    } catch {
    }
  }
  const envAppId = process.env.TB_APP_ID;
  if (envAppId) return envAppId;
  throw new Error(
    "\u7F3A\u5C11 APP_ID\uFF1A\u8BF7\u5728 ~/.yq-workflow/secrets.json \u7684 teambition.APP_ID \u586B\u5199\uFF0C\u6216\u8BBE TB_APP_ID \u73AF\u5883\u53D8\u91CF"
  );
}
function getBrokerUrl() {
  const url = process.env.TB_BROKER_URL;
  if (!url)
    throw new Error("\u7F3A\u5C11 TB_BROKER_URL \u73AF\u5883\u53D8\u91CF\uFF08OAuth Server \u5730\u5740\uFF0C\u5982 http://10.0.0.5:3001\uFF09");
  return url;
}
function getPort(server) {
  const addr = server.address();
  return addr && typeof addr === "object" ? addr.port : 0;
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
async function main() {
  const appId = getAppId();
  const brokerUrl = getBrokerUrl();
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
      res2.end("<html><body><h1>\u767B\u5F55\u6210\u529F\uFF0C\u53EF\u5173\u95ED\u6B64\u9875\u9762</h1></body></html>");
      server.close();
      resolve(authCode);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = getPort(server);
      const redirectUri = `http://127.0.0.1:${port}/callback`;
      const state = Math.random().toString(36).slice(2);
      const ssoUrl = `${API_BASE2}/oauth/sso?app_id=${encodeURIComponent(appId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;
      console.error(`SSO URL: ${ssoUrl}`);
      openBrowser(ssoUrl);
      console.error("\u6D4F\u89C8\u5668\u5DF2\u6253\u5F00\uFF0C\u8BF7\u5728\u6D4F\u89C8\u5668\u4E2D\u5B8C\u6210 Teambition \u767B\u5F55...");
    });
  });
  console.error("\u6536\u5230\u6388\u6743\u7801\uFF0C\u6B63\u5728\u6362\u53D6 token...");
  const res = await fetch(`${brokerUrl}/auth/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code })
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`\u6362\u53D6 token \u5931\u8D25\uFF1A${res.status} ${res.statusText} - ${text}`);
  }
  const tokenData = await res.json();
  saveUserToken({
    brokerUrl,
    accessToken: tokenData.accessToken,
    refreshToken: tokenData.refreshToken,
    userId: tokenData.userId,
    expireAt: Date.now() + tokenData.expiresIn * 1e3
  });
  console.error(`\u767B\u5F55\u6210\u529F\uFF01userId=${tokenData.userId}`);
}
main().catch((err) => {
  console.error(`\u9519\u8BEF\uFF1A${err.message}`);
  process.exit(1);
});
