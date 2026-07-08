#!/usr/bin/env node

// src/scripts/login.ts
import { createServer } from "node:http";
import { spawn } from "node:child_process";

// ../../packages/teambition/src/userToken.ts
import { existsSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
var TOKEN_FILE = () => join(homedir(), ".yq-workflow", "user-token.json");
function saveUserToken(token) {
  const f = TOKEN_FILE();
  mkdirSync(dirname(f), { recursive: true });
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
var FIXED_PORT = 17380;
var APP_ID = "69dc91520ff1806b7bb1bfbe";
var ORG_ID = "642089e0f9c3c52439c1a8c3";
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
async function main() {
  const brokerUrl = getBrokerUrl();
  const code = await new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname !== "/callback") {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      const authCode = url.searchParams.get("code");
      if (!authCode) {
        res.writeHead(400);
        res.end("missing code");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<html><body><h1>\u767B\u5F55\u6210\u529F\uFF0C\u53EF\u5173\u95ED\u6B64\u9875\u9762</h1></body></html>");
      server.close();
      resolve(authCode);
    });
    server.on("error", reject);
    server.listen(FIXED_PORT, "127.0.0.1", () => {
      const redirectUri = `http://127.0.0.1:${FIXED_PORT}/callback`;
      const state = Math.random().toString(36).slice(2);
      const ssoUrl = `${API_BASE2}/oauth/sso?app_id=${encodeURIComponent(APP_ID)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;
      console.error(`SSO URL: ${ssoUrl}`);
      openBrowser(ssoUrl);
      console.error("\u6D4F\u89C8\u5668\u5DF2\u6253\u5F00\uFF0C\u8BF7\u5728\u6D4F\u89C8\u5668\u4E2D\u5B8C\u6210 Teambition \u767B\u5F55...");
    });
  });
  console.error("\u6536\u5230\u6388\u6743\u7801\uFF0C\u6B63\u5728\u83B7\u53D6 userId...");
  const exchangeRes = await fetch(`${brokerUrl}/auth/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code })
  });
  if (!exchangeRes.ok) {
    const text = await exchangeRes.text();
    throw new Error(`\u83B7\u53D6 userId \u5931\u8D25\uFF1A${exchangeRes.status} ${exchangeRes.statusText} - ${text}`);
  }
  const { userId } = await exchangeRes.json();
  console.error("\u6B63\u5728\u83B7\u53D6 appToken...");
  const tokenRes = await fetch(`${brokerUrl}/auth/appToken`);
  if (!tokenRes.ok) {
    const text = await tokenRes.text();
    throw new Error(`\u83B7\u53D6 appToken \u5931\u8D25\uFF1A${tokenRes.status} ${tokenRes.statusText} - ${text}`);
  }
  const { appToken, expire } = await tokenRes.json();
  saveUserToken({
    brokerUrl,
    teambition: {
      appId: APP_ID,
      orgId: ORG_ID,
      userId,
      appToken,
      appTokenExpireAt: Date.now() + (expire ?? 7200) * 1e3
    }
  });
  console.error(`\u767B\u5F55\u6210\u529F\uFF01userId=${userId}`);
}
main().catch((err) => {
  console.error(`\u9519\u8BEF\uFF1A${err.message}`);
  process.exit(1);
});
