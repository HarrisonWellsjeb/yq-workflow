// src/utils/projectRoot.ts
import { existsSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
function resolveProjectRoot(start = process.cwd()) {
  let dir = resolve(start);
  for (; ; ) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}
function resolveWorkflowRoot(start = process.cwd()) {
  return join(resolveProjectRoot(start), ".yunqudev", "workflow");
}
function resolveCacheDir(start = process.cwd()) {
  return join(resolveProjectRoot(start), ".yunqudev", "cache");
}
export {
  resolveCacheDir,
  resolveProjectRoot,
  resolveWorkflowRoot
};
