// opencode/plugin.ts
import { tool } from "@opencode-ai/plugin";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
var __dirname = dirname(fileURLToPath(import.meta.url));
var SCRIPTS = join(__dirname, "scripts");
function run(script, args) {
  return new Promise((resolve) => {
    const child = spawn("node", [join(SCRIPTS, script), ...args]);
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => stdout += d);
    child.stderr.on("data", (d) => stderr += d);
    child.on(
      "close",
      (code) => resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code: code ?? 1 })
    );
  });
}
function fmt(r) {
  return JSON.stringify({ ok: r.code === 0, code: r.code, stdout: r.stdout, stderr: r.stderr });
}
var YunqudevPlugin = async () => {
  return {
    tool: {
      yunqudev_init: tool({
        description: "\u521D\u59CB\u5316\u5F00\u53D1\u6D41\u7A0B\u72B6\u6001\u673A\uFF08progress.json\uFF0C8 \u6B65\u5168 pending\uFF09\u3002\u7528\u6237\u5F00\u59CB\u4EFB\u52A1\u65F6\u8C03\u7528\u4E00\u6B21\u3002",
        args: { tbId: tool.schema.string() },
        async execute(args) {
          return fmt(await run("devFlow.js", ["init", args.tbId]));
        }
      }),
      yunqudev_next: tool({
        description: "\u67E5\u8BE2\u5F53\u524D\u4EFB\u52A1\u4E0B\u4E00\u4E2A\u672A\u5B8C\u6210\u6B65\u9AA4\u3002\u8FD4\u56DE {step:{name,auto,status}|null}\u3002\u6BCF\u6B21\u63A8\u8FDB\u524D\u8C03\u7528\u3002",
        args: { tbId: tool.schema.string() },
        async execute(args) {
          return fmt(await run("devFlow.js", ["next", args.tbId]));
        }
      }),
      yunqudev_fetch: tool({
        description: "\u62C9\u53D6 Teambition \u4EFB\u52A1\u8BE6\u60C5\u5E76\u751F\u6210 task.md\u3002auto \u6B65\u9AA4\uFF0C\u6210\u529F\u81EA\u52A8\u6807\u8BB0\u300C\u83B7\u53D6\u4EFB\u52A1\u8BE6\u60C5\u300Ddone\u3002\u7F3A\u51ED\u8BC1\u65F6 code=10\u3002",
        args: { tbId: tool.schema.string() },
        async execute(args) {
          return fmt(await run("devFlow.js", ["fetch", args.tbId]));
        }
      }),
      yunqudev_branch: tool({
        description: "\u5207\u6362\u5F00\u53D1\u5206\u652F\u3002auto \u6B65\u9AA4\uFF0C\u6210\u529F\u81EA\u52A8\u6807\u8BB0\u300C\u5207\u6362\u5206\u652F\u300Ddone\u3002\u7F3A sprintId \u6620\u5C04\u65F6 code=2\uFF0C\u9700\u63D0\u4F9B originBranch \u91CD\u8BD5\u3002",
        args: {
          tbId: tool.schema.string(),
          originBranch: tool.schema.string().optional()
        },
        async execute(args) {
          const a = ["branch", args.tbId];
          if (args.originBranch) a.push("--origin-branch", args.originBranch);
          return fmt(await run("devFlow.js", a));
        }
      }),
      yunqudev_commit: tool({
        description: "\u7EC4\u88C5\u89C4\u8303 commit \u5E76\u63D0\u4EA4\uFF08\u9700\u5148 git add \u6682\u5B58\uFF09\u3002auto \u6B65\u9AA4\uFF0C\u6210\u529F\u81EA\u52A8\u6807\u8BB0\u300C\u63D0\u4EA4\u4EE3\u7801\u300Ddone\u3002subject \u4E0D\u5E26 emoji/type/ticket \u524D\u7F00\u3002",
        args: {
          tbId: tool.schema.string(),
          subject: tool.schema.string(),
          body: tool.schema.string().optional(),
          footer: tool.schema.array(tool.schema.string()).optional()
        },
        async execute(args) {
          const a = ["commit", args.tbId, "--subject", args.subject];
          if (args.body) a.push("--body", args.body);
          for (const f of args.footer ?? []) a.push("--footer", f);
          return fmt(await run("devFlow.js", a));
        }
      }),
      yunqudev_post: tool({
        description: "push + \u521B\u5EFA GitLab MR + teambition \u7559\u75D5\u3002auto \u6B65\u9AA4\uFF0C\u6210\u529F\u81EA\u52A8\u6807\u8BB0\u300C\u521B\u5EFAMR\u7559\u75D5\u300Ddone\u3002\u9700\u5148\u9009\u597D\u8BC4\u5BA1\u4EBA assigneeId\u3002",
        args: {
          tbId: tool.schema.string(),
          assigneeId: tool.schema.number()
        },
        async execute(args) {
          return fmt(
            await run("devFlow.js", ["post", args.tbId, "--assignee-id", String(args.assigneeId)])
          );
        }
      }),
      yunqudev_mark: tool({
        description: "\u6807\u8BB0\u6B65\u9AA4\u72B6\u6001\u3002\u667A\u80FD\u6B65\u9AA4\uFF08\u5206\u6790\u4EE3\u7801/\u7F16\u7801/\u51C6\u5907\u63D0\u4EA4/\u9009\u62E9\u8BC4\u5BA1\u4EBA\uFF09\u5B8C\u6210\u540E\u7531 AI \u8C03\u7528\u6807\u8BB0 done\u3002",
        args: {
          tbId: tool.schema.string(),
          step: tool.schema.string(),
          status: tool.schema.enum(["pending", "doing", "done", "failed"])
        },
        async execute(args) {
          return fmt(await run("devFlow.js", ["mark", args.tbId, args.step, args.status]));
        }
      }),
      yunqudev_merge_members: tool({
        description: "\u83B7\u53D6\u5F53\u524D GitLab \u9879\u76EE\u6709\u5408\u5E76\u6743\u9650\u7684\u6210\u5458\u5217\u8868\uFF08\u542B id/name/username\uFF09\uFF0C\u7528\u4E8E\u9009\u62E9 MR \u8BC4\u5BA1\u4EBA\u3002",
        args: {},
        async execute() {
          return fmt(await run("gitlabMergeMembers.js", []));
        }
      }),
      yunqudev_login: tool({
        description: "\u767B\u5F55 Teambition\uFF08SSO\uFF09\u3002\u68C0\u6D4B\u5230\u672A\u767B\u5F55\uFF08\u7F3A user-token.json\uFF09\u65F6\u8C03\u7528\u3002\u4F1A\u81EA\u52A8\u6253\u5F00\u6D4F\u89C8\u5668\uFF0C\u7528\u6237\u5B8C\u6210\u767B\u5F55\u540E\u8FD4\u56DE userId\u3002\u9700 TB_BROKER_URL \u73AF\u5883\u53D8\u91CF\u3002",
        args: {},
        async execute() {
          return fmt(await run("devFlow.js", ["login"]));
        }
      }),
      yunqudev_login_gitlab: tool({
        description: "\u767B\u5F55 GitLab\uFF08OAuth\uFF09\u3002\u68C0\u6D4B\u5230\u7F3A gitlab token \u65F6\u8C03\u7528\u3002\u4F1A\u81EA\u52A8\u6253\u5F00\u6D4F\u89C8\u5668\uFF0C\u7528\u6237\u5B8C\u6210\u6388\u6743\u540E\u5199\u5165 user-token.json\u3002\u9700 TB_BROKER_URL \u73AF\u5883\u53D8\u91CF\u3002",
        args: {},
        async execute() {
          return fmt(await run("devFlow.js", ["login-gitlab"]));
        }
      })
    }
  };
};
export {
  YunqudevPlugin
};
