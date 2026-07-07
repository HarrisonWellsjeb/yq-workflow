#!/usr/bin/env node

// src/scripts/parseBranchName.ts
import { spawnSync } from "node:child_process";

// src/utils/parseBranchName.ts
var parseBranchName = (branch2) => {
  const m = branch2.match(/^(dev|fix)-(.+)-([A-Z]{4}-\d+)$/);
  if (!m) return null;
  return { type: m[1], version: m[2], ticket: m[3] };
};

// src/scripts/parseBranchName.ts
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
var args = parseArgs(process.argv.slice(2));
var branch = args["branch"];
if (!branch) {
  branch = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    encoding: "utf8"
  }).stdout.trim();
}
var parsed = parseBranchName(branch);
if (!parsed) {
  console.error(`\u5206\u652F ${branch} \u4E0D\u7B26\u5408 {type}-{version}-{ticket} \u89C4\u8303\uFF08\u5982 fix-5.9.1-LTNQ-19995\uFF09`);
  process.exit(1);
}
console.log(JSON.stringify(parsed));
