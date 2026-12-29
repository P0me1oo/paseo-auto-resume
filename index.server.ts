import type { PluginServerContext } from "@getpaseo/plugin/server";
import { join } from "node:path";
import { homedir } from "node:os";
import { enabled, waiting, retried, pending, language } from "./shared/keys.ts";
import {
  afterLastMessage,
  historyFailure,
  quotaError,
  readQuota,
} from "./server/quota.ts";
import { localSession } from "./server/local.ts";
import { checkHistory, checkSetup } from "./shared/check.ts";
import { setupStatus } from "./server/setup.ts";
import { notice, noticeLanguage } from "./server/notices.ts";
import { scheduler, eligible } from "./server/scheduler.ts";

export default function contribute(server: PluginServerContext) {
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  server.handle(checkSetup, async () => setupStatus(home));
  const queue = scheduler({
    file: join(home, "plugin-data/paseo-auto-resume/jobs.json"),
    connect: (run) => localSession(home, run),
    read: readQuota,
    cacheFile: join(
      process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
      "magpie",
      "quotas.json",
    ),
    async notify(id, reason, locale) {
      await server.notifications.send({
        ...notice(reason, locale),
        key: "resume-" + id,
        open: { type: "agent", agentId: id },
      });
    },
  });
  // 回调可以交错执行。用对象区分轮次，兼容没有轮次编号的事件。
  const latest = new Map<string, { turnId: string | null; handled: boolean }>();
  const checking = new Set<string>();
  server.handle(checkHistory, async ({ id, token }, { paseo }) => {
    const request = JSON.stringify([id, token]);
    if (checking.has(request)) return false;
    checking.add(request);
    const h = paseo.agents.ref(id);
    let locale = noticeLanguage(undefined);
    try {
      const a = (await h.refresh())?.agent;
      locale = noticeLanguage(a?.metadata?.[language]);
      if (
        token === "off" &&
        a?.metadata?.[pending] === "off" &&
        !a.metadata[enabled]
      ) {
        queue.cancel(id);
        await h.setMetadata({ [pending]: null });
        return false;
      }
      if (
        !a ||
        a.metadata?.[pending] !== token ||
        a.metadata[enabled] !== token
      )
        return false;
      await h.setMetadata({ [pending]: null });
      const key = { id, token, userAt: a.lastUserMessageAt };
      if (!eligible(a, key) || a.metadata[waiting] || a.metadata[retried])
        return false;
      const page = await h.timeline.refetch({
        direction: "tail",
        limit: 8,
        wholeTurns: false,
      });
      const failure = historyFailure(page.entries, a.lastUserMessageAt);
      if (!failure) return false;
      const current = (await h.refresh())?.agent;
      if (
        !current ||
        !eligible(current, key) ||
        current.metadata?.[waiting] ||
        current.metadata?.[retried]
      )
        return false;
      queue.add({
        ...key,
        language: locale,
        turn: failure.turnId ?? null,
        at: Date.now() + 250,
      });
      return true;
    } catch {
      await server.notifications.send({
        ...notice("history", locale),
        open: { type: "agent", agentId: id },
      });
      return false;
    } finally {
      checking.delete(request);
    }
  });
  const before = server.addHook(
    "agent.turn.before",
    async ({ agent, turnId }, { paseo }) => {
      if (agent.provider !== "codex") return;
      latest.set(agent.id, { turnId, handled: false });
      queue.cancel(agent.id);
      if (agent.metadata[waiting] || agent.metadata[pending])
        await paseo.agents
          .ref(agent.id)
          .setMetadata({ [waiting]: null, [pending]: null });
    },
  );
  const archive = server.addHook(
    "agent.archive.after",
    async ({ agent }, { paseo }) => {
      latest.delete(agent.id);
      queue.cancel(agent.id);
      if (agent.metadata[waiting] || agent.metadata[pending])
        await paseo.agents
          .ref(agent.id)
          .setMetadata({ [waiting]: null, [pending]: null });
    },
  );
  const after = server.addHook(
    "agent.turn.after",
    async ({ agent, turnId, outcome }, { paseo }) => {
      const token = agent.metadata[enabled];
      if (
        agent.provider !== "codex" ||
        agent.background ||
        typeof token !== "string"
      )
        return;
      const h = paseo.agents.ref(agent.id);
      const previous = latest.get(agent.id);
      if (
        turnId &&
        previous?.turnId &&
        (previous.turnId !== turnId || previous.handled)
      )
        return;
      const turn = { turnId, handled: false };
      latest.set(agent.id, turn);
      const hit =
        outcome.kind === "failed" &&
        quotaError(outcome.error.message, outcome.error.code);
      let failure;
      if (!hit && outcome.kind !== "canceled") {
        const page = await h.timeline.refetch({
          direction: "tail",
          limit: 8,
          wholeTurns: false,
        });
        if (latest.get(agent.id) !== turn) return;
        failure = historyFailure(page.entries, null, turnId);
      }
      if (!hit && !failure && agent.metadata[retried] !== token) return;
      const a = (await h.refresh())?.agent;
      if (
        !a ||
        a.metadata?.[enabled] !== token ||
        latest.get(agent.id) !== turn
      )
        return;
      if (
        !hit &&
        (!failure || !afterLastMessage(failure, a.lastUserMessageAt))
      ) {
        if (a.metadata[retried] === token)
          await h.setMetadata({ [retried]: null });
        return;
      }
      turn.handled = true;
      queue.add({
        id: agent.id,
        turn: turnId,
        language: noticeLanguage(a.metadata[language]),
        token,
        userAt: a.lastUserMessageAt,
        at: Date.now() + 1000,
      });
    },
  );
  return () => {
    queue.stop();
    before();
    after();
    archive();
  };
}
