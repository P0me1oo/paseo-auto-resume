import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import contribute from "../index.server.ts";
import { enabled, pending, retried } from "../shared/keys.ts";
import { checkHistory } from "../shared/check.ts";
import { historyFailure } from "../server/quota.ts";

const failure = {
  timestamp: "2026-12-27T17:35:06.745Z",
  item: {
    type: "assistant_message",
    text: "[System Error] Your workspace is out of credits. Add credits to continue.\n\ncode: usageLimitExceeded",
  },
};
const sentAt = "2026-12-27T16:49:35.988Z";

function setup(t: import("node:test").TestContext) {
  const home = mkdtempSync(join(tmpdir(), "auto-resume-hooks-"));
  const original = process.env.PASEO_HOME;
  process.env.PASEO_HOME = home;
  const callbacks = new Map<string, Function>();
  const dispose = contribute({
    handle(contract: { name: string }, handler: Function) {
      callbacks.set(contract.name, handler);
    },
    addHook(name: string, handler: Function) {
      callbacks.set(name, handler);
      return () => callbacks.delete(name);
    },
  } as unknown as PluginServerContext);
  t.after(() => {
    dispose();
    if (original) process.env.PASEO_HOME = original;
    else delete process.env.PASEO_HOME;
    rmSync(home, { recursive: true });
  });
  const agent = {
    id: "test",
    provider: "codex",
    metadata: {} as Record<string, string>,
    lastUserMessageAt: sentAt,
  };
  const entries: Parameters<typeof historyFailure>[0] = [];
  const context = {
    paseo: {
      agents: {
        ref: () => ({
          refresh: async () => ({ agent }),
          timeline: { refetch: async () => ({ entries }) },
          setMetadata: async (p: object) => Object.assign(agent.metadata, p),
        }),
      },
    },
  };
  const fire = (
    event: string,
    turnId: string,
    kind = "failed",
    message = "usageLimitExceeded",
  ) =>
    callbacks.get("agent." + event)!(
      { agent, turnId, outcome: { kind, error: { message } } },
      context,
    );
  const file = join(home, "plugin-data/paseo-auto-resume/jobs.json");
  const size = () =>
    existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).length : 0;
  return {
    agent,
    entries,
    fire,
    size,
    check: callbacks.get(checkHistory.name)!,
  };
}

test("默认关闭，用户取消和网络异常不入队，额度错误入队，手动继续或归档取消", async (t) => {
  const { agent, fire, size } = setup(t);
  await fire("turn.after", "1");
  assert.equal(size(), 0);
  agent.metadata[enabled] = "on";
  await fire("turn.after", "2", "canceled");
  await fire("turn.before", "3");
  await fire("turn.after", "3", "failed", "network timeout");
  assert.equal(size(), 0);
  await fire("turn.before", "4");
  await fire("turn.after", "4");
  assert.equal(size(), 1);
  await fire("turn.before", "5");
  assert.equal(size(), 0);
  await fire("turn.after", "5");
  assert.equal(size(), 1);
  await fire("archive.after", "5");
  assert.equal(size(), 0);
});

test("实时检查只处理本轮最后一次额度中断", async (t) => {
  const { agent, fire, size, entries } = setup(t);
  agent.metadata[enabled] = "on";
  entries.push(failure);
  agent.lastUserMessageAt = "2026-12-27T18:00:00Z";
  await fire("turn.before", "6");
  await fire("turn.after", "6", "completed");
  assert.equal(size(), 0, "不应把上一次无轮次编号的错误当成本轮中断");
  agent.lastUserMessageAt = sentAt;
  for (const item of [
    { type: "notification", message: "Turn canceled" },
    { type: "tool_call" },
  ]) {
    entries.push({ timestamp: failure.timestamp, item });
    await fire("turn.before", "7");
    await fire("turn.after", "7", "completed");
    assert.equal(size(), 0, "停止或工具调用之后不能补发");
    entries.pop();
  }
  await fire("turn.before", "8");
  await fire("turn.after", "8", "completed");
  assert.equal(size(), 1, "本轮独立的系统错误仍然应触发");
});

test("旧轮次的检查晚于新一轮返回，不能清除防重复标记", async (t) => {
  const { agent, fire, size } = setup(t);
  agent.metadata[enabled] = "on";
  await fire("turn.before", "9");
  agent.metadata[retried] = "on";
  const late = fire("turn.after", "9", "completed");
  await fire("turn.before", "10");
  await late;
  assert.equal(size(), 0);
  assert.equal(agent.metadata[retried], "on");
});

test("只接受最近一轮额度错误，忽略配置警告，排除手动停止、正常完成和后续消息", () => {
  const later = (type: string, message = "") => ({
    timestamp: "2026-12-27T17:36:06.745Z",
    item: { type, message },
  });
  assert.equal(
    historyFailure(
      [
        failure,
        later(
          "notification",
          "Codex is ignoring 1 unrecognized configuration setting",
        ),
      ],
      sentAt,
    ),
    failure,
  );
  for (const item of [
    later("notification", "Turn canceled"),
    later("assistant_message"),
    later("user_message"),
    later("tool_call"),
  ]) {
    assert.equal(historyFailure([failure, item], sentAt), undefined);
  }
  assert.equal(historyFailure([failure], "2026-12-27T18:00:00Z"), undefined);
});

test("开启时检查已关闭但可恢复的会话，只入队一次，排除运行、审批、归档及过期请求", async (t) => {
  const { check, size } = setup(t);
  const agent = {
    id: "test",
    provider: "codex",
    status: "closed",
    persistence: {},
    metadata: { [enabled]: "new", [pending]: "new" },
    lastUserMessageAt: sentAt,
    pendingPermissions: [] as string[],
    archivedAt: null as string | null,
  };
  let reads = 0;
  const ctx = {
    paseo: {
      agents: {
        ref: () => ({
          refresh: async () => ({ agent }),
          setMetadata: async (p: object) => Object.assign(agent.metadata, p),
          timeline: {
            refetch: async () => {
              reads++;
              return { entries: [failure] };
            },
          },
        }),
      },
    },
  };
  const run = (token = "new") => check({ id: "test", token }, ctx);
  assert.equal(await run("old"), false);
  agent.status = "running";
  assert.equal(await run(), false);
  agent.status = "idle";
  agent.pendingPermissions.push("approve");
  agent.metadata[pending] = "new";
  assert.equal(await run(), false);
  agent.pendingPermissions = [];
  agent.archivedAt = "yesterday";
  agent.metadata[pending] = "new";
  assert.equal(await run(), false);
  assert.equal(reads, 0);
  agent.archivedAt = null;
  agent.status = "closed";
  agent.metadata[pending] = "new";
  assert.deepEqual(await Promise.all([run(), run("old"), run()]), [
    true,
    false,
    false,
  ]);
  assert.equal(await run(), false);
  assert.equal(reads, 1);
  assert.equal(size(), 1);
});
