import test from "node:test";
import assert from "node:assert/strict";
import { waitingForReset } from "../client/waiting.ts";
import { enabled, waiting } from "../shared/keys.ts";

type Agent = Parameters<typeof waitingForReset>[0];

function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    hostId: "local",
    workspaceId: "A",
    provider: "codex",
    background: false,
    status: "error",
    attentionReason: "error",
    metadata: { [enabled]: "on", [waiting]: Date.now() + 60000 },
    ...overrides,
  };
}

const visible = (a: Agent) => waitingForReset(a, "local", "A");

test("仅开启开关、已关闭、等待确认和已过期均不显示额度标记", () => {
  const states: Agent["metadata"][] = [
    {},
    { [enabled]: "on" },
    { [waiting]: Date.now() + 60000 },
    { [enabled]: "on", [waiting]: "unknown" },
    { [enabled]: "on", [waiting]: null },
    { [enabled]: "on", [waiting]: Date.now() - 1 },
  ];
  for (const metadata of states)
    assert.equal(visible(agent({ metadata })), false);
});

test("不同主机、工作区、非 Codex、后台、运行及审批会话不影响当前标记", () => {
  for (const other of [
    agent({ hostId: "remote" }),
    agent({ workspaceId: "B" }),
    agent({ provider: "claude" }),
    agent({ background: true }),
    agent({ status: "running" }),
    agent({ status: "initializing" }),
    agent({ attentionReason: "permission" }),
  ])
    assert.equal(visible(other), false);
});

test("同一工作区最后一个等待结束后才隐藏标记", () => {
  const agents = [agent(), agent({ status: "closed" })];
  assert.equal(agents.filter(visible).length, 2);
  agents[0] = agent({ metadata: {} });
  assert.equal(agents.some(visible), true);
  agents[1] = agent({ status: "idle", metadata: { [enabled]: "on" } });
  assert.equal(agents.some(visible), false);
});
