import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { revised } from "../server/cache.ts";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  renameSync,
  readFileSync,
} from "node:fs";
import type { PaseoApi } from "@getpaseo/client";
import { scheduler } from "../server/scheduler.ts";
import { enabled, waiting } from "../shared/keys.ts";
import {
  availability,
  report,
  quotaError,
  historyFailure,
  sharedRead,
  type Availability,
} from "../server/quota.ts";

test("逐账号计算所有窗口恢复时间，再选最早可用账号", () => {
  const blocked = (ms: number) => ({
    remaining: 0,
    resetsAt: new Date(ms).toISOString(),
  });
  const accounts = [
    { provider: "codex", windows: [blocked(10), blocked(80)] },
    { provider: "codex", windows: [blocked(30), { remaining: 20 }] },
  ];
  assert.deepEqual(availability(accounts, 1), { ready: false, next: 30 });
  assert.deepEqual(
    availability(
      [...accounts, { provider: "codex", windows: [{ remaining: 1 }] }],
      1,
    ),
    { ready: true, next: 30 },
  );
});
test("过期数据、无时间及读取错误均不触发", () => {
  assert.deepEqual(
    availability(
      [
        { provider: "codex", windows: [{ remaining: 0 }] },
        { provider: "codex", error: "offline", windows: [{ remaining: 90 }] },
        {
          provider: "codex",
          windows: [{ remaining: 0, resetsAt: new Date(1).toISOString() }],
        },
      ],
      2,
    ),
    { ready: false, next: null },
  );
});
test("识别历史会话系统错误，忽略普通文本和旧轮次", () => {
  const item = {
    type: "assistant_message",
    text: "[System Error] Your workspace is out of credits. Add credits to continue.\n\ncode: usageLimitExceeded",
  };
  const timestamp = "2026-12-28T12:00:00Z";
  assert(
    historyFailure(
      [
        { item, timestamp },
        { item: { type: "notification" }, timestamp },
      ],
      null,
      "a",
    ),
  );
  assert(!historyFailure([{ item, timestamp, turnId: "b" }], null, "a"));
  assert(
    !historyFailure(
      [
        { item, timestamp },
        { item: { type: "user_message" }, timestamp },
      ],
      null,
      "a",
    ),
  );
  assert(
    !historyFailure(
      [{ timestamp, item: { ...item, text: "usage_limit_exceeded" } }],
      null,
      "a",
    ),
  );
  assert(quotaError("", "usage_limit_exceeded"));
  assert(!quotaError("429 too many requests"));
});
test("查询进行中与短时间连续触发共用结果", async () => {
  let count = 0;
  const read = sharedRead(async () => {
    count++;
    return { ready: true, next: null };
  });
  await Promise.all([read(), read()]);
  await read();
  assert.equal(count, 1);
});

test("同时查询共用一次失败，下一次独立查询可以立即恢复", async () => {
  let count = 0;
  const read = sharedRead(async () => {
    if (++count === 1) throw Error("timeout");
    return { ready: true, next: null };
  });
  await Promise.all([
    assert.rejects(read(), /timeout/),
    assert.rejects(read(), /timeout/),
  ]);
  assert.equal(count, 1);
  assert.equal((await read()).ready, true);
  assert.equal(count, 2);
});

function setup(t: import("node:test").TestContext, onSend?: () => void) {
  const path = mkdtempSync(join(tmpdir(), "auto-resume-"));
  let reads = 0,
    quota: Availability = { ready: true, next: null };
  const sent: string[] = [],
    notices: string[] = [];
  const agents = new Map(
    ["A", "B"].map((id) => [
      id,
      {
        id,
        provider: "codex",
        status: "idle",
        pendingPermissions: [],
        lastUserMessageAt: "first",
        metadata: { [enabled]: "on" } as Record<string, unknown>,
      },
    ]),
  );
  const api = {
    agents: {
      ref(id: string) {
        const agent = agents.get(id)!;
        return {
          refresh: async () => ({ agent }),
          setMetadata: async (p: object) => Object.assign(agent.metadata, p),
          send: async (text: string) => {
            onSend?.();
            sent.push(id + text);
          },
        };
      },
    },
  } as unknown as PaseoApi;
  const cacheFile = join(path, "quotas.json");
  const io = {
    cacheFile,
    file: join(path, "jobs.json"),
    connect: async (run: (api: PaseoApi) => Promise<void>) => run(api),
    read: async () => {
      reads++;
      return quota;
    },
    notify: async (id: string) => {
      notices.push(id);
    },
  };
  let q = scheduler(io);
  t.after(() => {
    q.stop();
    rmSync(path, { recursive: true });
  });
  return {
    write: (value: unknown) => {
      writeFileSync(
        cacheFile + ".tmp",
        typeof value === "string" ? value : JSON.stringify(value),
      );
      renameSync(cacheFile + ".tmp", cacheFile);
    },
    stored: () => readFileSync(io.file, "utf8"),
    sent,
    notices,
    agents,
    reads: () => reads,
    set: (a: Availability) => (quota = a),
    restart: () => {
      q.stop();
      q = scheduler(io);
    },
    add: (id: string, turn = "1") =>
      q.add({ id, token: "on", userAt: "first", turn, at: 0 }),
    wake: () => q.wake(),
    checkCache: () => q.wake(true),
    cancel: (id: string) => q.cancel(id),
  };
}
test("两个会话同一时刻各发一次继续，合并查询", async (t) => {
  const s = setup(t);
  s.add("A");
  s.add("A");
  s.add("B");
  await Promise.all([s.wake(), s.wake()]);
  assert.equal(s.reads(), 1);
  assert.deepEqual(s.sent.sort(), ["A继续", "B继续"]);
});
test("等待期间无查询，重启后按时恢复", async (t) => {
  const s = setup(t);
  const now = Date.now();
  const mock = t.mock.method(Date, "now", () => now);
  s.set({ ready: false, next: now + 60000 });
  s.add("A");
  await s.wake();
  assert.equal(s.agents.get("A")!.metadata[waiting], now + 63000);
  s.restart();
  await s.wake();
  assert.equal(s.reads(), 1);
  assert.deepEqual(s.sent, []);
  mock.mock.mockImplementation(() => now + 63000);
  s.set({ ready: true, next: null });
  await s.wake();
  await s.wake();
  assert.deepEqual(s.sent, ["A继续"]);
  assert.equal(s.reads(), 2);
});
test("关闭后重开或手动发送不会恢复旧任务", async (t) => {
  const s = setup(t);
  s.add("A");
  s.add("B");
  s.agents.get("A")!.metadata[enabled] = "new";
  s.agents.get("B")!.lastUserMessageAt = "later";
  await s.wake();
  assert.equal(s.reads(), 0);
  assert.deepEqual(s.sent, []);
});
test("已取消或正在执行的任务不触发", async (t) => {
  const s = setup(t);
  s.add("A");
  s.add("B");
  s.cancel("A");
  s.agents.get("B")!.status = "running";
  await s.wake();
  assert.equal(s.reads(), 0);
});
test("网关持续报错且额度仍显示可用时阻断循环", async (t) => {
  const s = setup(t);
  s.add("A");
  await s.wake();
  s.add("A", "2");
  await s.wake();
  assert.deepEqual(s.sent, ["A继续"]);
  assert.deepEqual(s.notices, ["A"]);
});
test("到期仍无额度，使用新时间继续等待", async (t) => {
  const s = setup(t);
  const now = Date.now();
  const mock = t.mock.method(Date, "now", () => now);
  s.set({ ready: false, next: now + 10000 });
  s.add("A");
  await s.wake();
  mock.mock.mockImplementation(() => now + 13000);
  s.set({ ready: false, next: now + 20000 });
  await s.wake();
  assert.equal(s.agents.get("A")!.metadata[waiting], now + 23000);
  assert.deepEqual(s.sent, []);
  mock.mock.mockImplementation(() => now + 23000);
  s.set({ ready: true, next: null });
  await s.wake();
  assert.deepEqual(s.sent, ["A继续"]);
});
test("无重置时间只提醒一次", async (t) => {
  const s = setup(t);
  s.add("A");
  s.set({ ready: false, next: null });
  await s.wake();
  await s.wake();
  assert.deepEqual(s.notices, ["A"]);
  assert.equal(s.reads(), 1);
});

test("发送失败时显示等待确认，不重复发送", async (t) => {
  const s = setup(t, () => {
    throw Error("send failed");
  });
  s.add("A");
  await s.wake();
  await s.wake();
  assert.equal(s.agents.get("A")!.metadata[waiting], "unknown");
  assert.deepEqual(s.notices, ["A"]);
  assert.equal(s.stored(), "[]");
});

test("发送失败前已手动继续，不覆盖新状态", async (t) => {
  const s = setup(t, () => {
    s.agents.get("A")!.lastUserMessageAt = "later";
    throw Error("send failed");
  });
  s.add("A");
  await s.wake();
  assert.equal(s.agents.get("A")!.metadata[waiting], null);
  assert.deepEqual(s.notices, []);
});

const card = (user: string, reset: number) => ({
  provider: "codex",
  user,
  windows: [
    {
      used: reset ? 100 : 4,
      resetsAt: new Date(reset || Date.now() + 60000).toISOString(),
    },
    { used: 50 },
  ],
});
const cached = (user: string, reset: number, at = Date.now()) => ({
  at: new Date(at).toISOString(),
  quota: card(user, reset),
});

test("新缓存的重置时间相同时也记住读取时间，重启后拒绝旧余额", async (t) => {
  const s = setup(t),
    now = Date.now(),
    reset = now + 60000;
  s.set(report([card("a", reset)], now - 5000));
  s.add("A");
  await s.wake();
  s.write({ a: cached("a", reset, now - 1000) });
  await s.checkCache();
  s.write({ a: cached("a", 0, now - 3000) });
  s.restart();
  await s.checkCache();
  assert.deepEqual(s.sent, []);
  assert.equal(s.agents.get("A")!.metadata[waiting], reset + 3000);
  s.write({ a: cached("a", 0, now) });
  await s.checkCache();
  assert.deepEqual(s.sent, ["A继续"]);
  assert.equal(s.reads(), 1);
});

test("额度查询失败时可按旧时间等待，后续新缓存仍能提前恢复", async (t) => {
  const s = setup(t),
    now = Date.now();
  s.set(
    report([{ ...card("a", now + 60000), readError: "timeout" }], now - 2000),
  );
  s.add("A");
  await s.wake();
  assert.deepEqual(s.sent, []);
  s.write({ a: cached("a", 0, now) });
  await s.checkCache();
  assert.deepEqual(s.sent, ["A继续"]);
});

test("连续原子替换：官方提前重置，两个等待会话仅各续跑一次，不查询 Magpie", async (t) => {
  const s = setup(t),
    now = Date.now();
  s.set(report([card("account-A", now + 6 * 86400000)], now - 5000));
  s.add("A");
  s.add("B");
  await s.wake();
  assert(!s.stored().includes("account-A"));
  s.write({
    old: cached("removed", 0),
    stale: cached("account-A", 0, now - 900000),
  });
  await delay(450);
  assert.deepEqual(s.sent, []);
  s.write("{");
  await delay(450);
  assert.deepEqual(s.sent, []);
  for (let n = 0; n < 4; n++) s.write({ a: cached("account-A", 0) });
  await delay(550);
  assert.deepEqual(s.sent.sort(), ["A继续", "B继续"]);
  s.write({ a: cached("account-A", 0) });
  await delay(400);
  assert.equal(s.sent.length, 2);
  assert.equal(s.reads(), 1);
});
test("单账号用卡，先修正两次预计时间，再按最新缓存恢复，不受其他账号影响", async (t) => {
  const s = setup(t),
    now = Date.now();
  s.set(report([card("a", now + 100000), card("b", now + 80000)], now - 5000));
  s.add("A");
  await s.wake();
  s.write({ a: cached("a", now + 30000) });
  await delay(500);
  assert.equal(s.agents.get("A")!.metadata[waiting], now + 33000);
  s.write({ a: cached("a", now + 120000) });
  await delay(500);
  assert.equal(s.agents.get("A")!.metadata[waiting], now + 83000);
  s.write({ b: cached("b", 0) });
  await delay(500);
  assert.deepEqual(s.sent, ["A继续"]);
  assert.equal(s.reads(), 1);
});
test("重启后补读缓存，已手动继续的会话不会重复发送", async (t) => {
  const s = setup(t),
    now = Date.now();
  s.set(report([card("a", now + 60000)], now - 2000));
  s.add("A");
  s.add("B");
  await s.wake();
  s.agents.get("B")!.lastUserMessageAt = "later";
  s.write({ a: cached("a", 0) });
  s.restart();
  await delay(80);
  assert.deepEqual(s.sent, ["A继续"]);
  assert.equal(s.reads(), 1);
});
test("相同额度、已可用账号的重复刷新、过期窗口不会触发提前续跑", () => {
  const now = Date.now();
  const base = report(
    [card("a", 0), card("b", now + 80000)],
    now - 10000,
  ).snapshot!;
  const same = report([card("a", 0), card("b", now + 80000)], now).snapshot!;
  assert.deepEqual(revised(base, same, now), {
    ready: false,
    next: now + 80000,
    snapshot: same,
  });
  assert.equal(revised(same, same, now), undefined);
  assert.equal(
    availability(
      [
        {
          provider: "codex",
          windows: [{ used: 0, notReadSince: new Date().toISOString() }],
        },
      ],
      now,
    ).ready,
    false,
  );
});
test("暂不可用的账号保留预计恢复时间，不能用余额误触发", () => {
  const now = Date.now();
  const cards = [
    { ...card("a", now + 50000), held: true },
    { ...card("b", 0), held: true },
  ];
  assert.deepEqual(availability(cards, now), {
    next: now + 50000,
    ready: false,
  });
});
test("监听期间关闭开关，缓存更新不会发送", async (t) => {
  const s = setup(t),
    now = Date.now();
  s.set(report([card("a", now + 60000)], now - 5000));
  s.add("A");
  await s.wake();
  s.agents.get("A")!.metadata[enabled] = null;
  s.write({ a: cached("a", 0) });
  await delay(500);
  assert.equal(s.stored(), "[]");
  assert.deepEqual(s.sent, []);
  assert.equal(s.reads(), 1);
});
