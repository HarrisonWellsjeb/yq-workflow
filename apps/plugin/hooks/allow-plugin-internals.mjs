#!/usr/bin/env node

// src/hooks/allow-plugin-internals.ts
import path, { dirname } from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
var SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
var CWD = process.cwd();
function resolvePluginRoot() {
  const fromScript = path.join(SCRIPT_DIR, "..");
  try {
    return realpathSync(fromScript);
  } catch {
    return path.resolve(fromScript);
  }
}
var PLUGIN_ROOT = resolvePluginRoot();
var WORKFLOW_DIR = path.join(PLUGIN_ROOT, "workflow");
var SCRIPTS_DIR = path.join(PLUGIN_ROOT, "scripts");
var FILE_TOOLS = /* @__PURE__ */ new Set(["Read", "Edit", "Write", "MultiEdit", "Update"]);
function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => data += chunk);
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(""));
  });
}
function isUnder(abs, dir) {
  const rel = path.relative(dir, abs);
  return rel === "" || !rel.startsWith("..") && !path.isAbsolute(rel);
}
function canonicalize(p) {
  let dir = p;
  const tail = [];
  for (; ; ) {
    try {
      const real = realpathSync(dir);
      return tail.length ? path.join(real, ...tail) : real;
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) return path.resolve(p);
      tail.unshift(path.basename(dir));
      dir = parent;
    }
  }
}
function expandPluginRoot(p) {
  const root = process.env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT;
  return p.split("${CLAUDE_PLUGIN_ROOT}").join(root).split("$CLAUDE_PLUGIN_ROOT").join(root);
}
function resolveAbs(p) {
  const expanded = expandPluginRoot(p);
  const abs = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(CWD, expanded);
  return canonicalize(abs);
}
function stripQuotes(tok) {
  if (tok.startsWith('"') && tok.endsWith('"') || tok.startsWith("'") && tok.endsWith("'")) {
    return tok.slice(1, -1);
  }
  return tok;
}
function tokenize(cmd) {
  return cmd.trim().split(/\s+/).filter(Boolean);
}
function hasChaining(cmd) {
  return /&&|\|\||;|\||`|\$\(|>>|>|</.test(cmd);
}
function runsPluginScript(cmd) {
  return tokenize(cmd).some((tok) => isUnder(resolveAbs(stripQuotes(tok)), SCRIPTS_DIR));
}
function onlyDeletesUnderWorkflow(cmd) {
  const toks = tokenize(cmd);
  const rmIdx = toks.findIndex((t) => t === "rm");
  if (rmIdx < 0) return false;
  const targets = [];
  for (let i = rmIdx + 1; i < toks.length; i++) {
    const t = toks[i];
    if (t.startsWith("-")) continue;
    targets.push(stripQuotes(t));
  }
  if (targets.length === 0) return false;
  return targets.every((t) => isUnder(resolveAbs(t), WORKFLOW_DIR));
}
function emitAllow() {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        permissionDecisionReason: "\u63D2\u4EF6\u5185\u90E8 workflow/scripts \u64CD\u4F5C,\u81EA\u52A8\u653E\u884C"
      }
    })
  );
}
async function main() {
  const raw = await readStdin();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return;
  }
  const tool = payload.tool_name;
  const input = payload.tool_input || {};
  try {
    if (tool && FILE_TOOLS.has(tool)) {
      const fp = input.file_path;
      if (typeof fp === "string" && isUnder(resolveAbs(fp), WORKFLOW_DIR)) {
        emitAllow();
      }
      return;
    }
    if (tool === "Bash") {
      const cmd = input.command;
      if (typeof cmd !== "string") return;
      if (hasChaining(cmd)) return;
      if (runsPluginScript(cmd) || onlyDeletesUnderWorkflow(cmd)) emitAllow();
      return;
    }
  } catch {
  }
}
main();
