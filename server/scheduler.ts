import type { PaseoApi, PaseoAgent } from "@getpaseo/client";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { enabled, waiting, retried } from "../shared/keys.ts";
import { watchCache, readCache, revised } from "./cache.ts";
import type { Availability, Snapshot } from "./quota.ts";
import type { Language, PauseReason } from "./notices.ts";

const resetDelay = 3000;

type Job = {
  id: string;
  token: string;
  turn: string | null;
  userAt: string | null;
  at: number;
  reset: boolean;
  language?: Language;
  snapshot?: Snapshot;
};
type Backend = {
  cacheFile?: string;
  file: string;
  connect: (run: (api: PaseoApi) => Promise<void>) => Promise<void>;
  read: () => Promise<Availability>;
  notify: (
    id: string,
    reason: PauseReason,
    language?: Language,
  ) => Promise<void>;
};

export function eligible(
  a: PaseoAgent,
  job: Pick<Job, "id" | "userAt" | "token">,
) {
  return (
    a.id === job.id &&
    a.provider === "codex" &&
    !a.archivedAt &&
    !a.background &&
    a.metadata?.[enabled] === job.token &&
    a.lastUserMessageAt === job.userAt &&
    (a.status === "idle" ||
      a.status === "error" ||
      (a.status === "closed" && !!a.persistence)) &&
    !a.activeTurn &&
    !a.nextTurnPending &&
    !a.pendingPermissions.length
  );
}

export function scheduler(io: Backend) {
  const jobs = new Map<string, Job>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let unwatch: (() => void) | undefined;
  let dirty = false;
  function cacheChanged() {
    if (stopped || !unwatch) return;
    if (busy.size) {
      dirty = true;
      return;
    }
    void wake(true);
  }
  const busy = new Set<Job>();
  if (existsSync(io.file)) {
    for (const job of JSON.parse(readFileSync(io.file, "utf8")) as Job[])
      jobs.set(job.id, job);
  }
  function arm() {
    clearTimeout(timer);
    if (stopped) return;
    const waitingForQuota = [...jobs.values()].some(
      (j) => j.reset && j.snapshot && Object.keys(j.snapshot).length,
    );
    if (waitingForQuota && io.cacheFile && !unwatch) {
      unwatch = watchCache(io.cacheFile, cacheChanged);
      queueMicrotask(cacheChanged);
    } else if (!waitingForQuota && unwatch) {
      unwatch();
      unwatch = undefined;
    }
    let at = Infinity;
    for (const job of jobs.values())
      if (!busy.has(job)) at = Math.min(at, job.at);
    if (Number.isFinite(at))
      timer = setTimeout(
        () => void wake(),
        Math.min(2147483647, Math.max(0, at - Date.now())),
      );
  }
  function save() {
    mkdirSync(dirname(io.file), { recursive: true, mode: 0o700 });
    writeFileSync(io.file + ".tmp", JSON.stringify([...jobs.values()]), {
      mode: 0o600,
    });
    renameSync(io.file + ".tmp", io.file);
    arm();
  }
  function cancel(id: string) {
    if (jobs.delete(id)) save();
  }
  function current(j: Job) {
    return !stopped && jobs.get(j.id) === j;
  }
  async function reportPause(j: Job, reason: PauseReason, api?: PaseoApi) {
    if (stopped || jobs.has(j.id)) return;
    if (api) {
      const h = api.agents.ref(j.id);
      const a = (await h.refresh().catch(() => null))?.agent;
      if (stopped || jobs.has(j.id) || (a && !eligible(a, j))) return;
      if (a) await h.setMetadata({ [waiting]: "unknown" }).catch(() => {});
    }
    await io.notify(j.id, reason, j.language).catch(() => {});
  }
  async function pause(j: Job, reason: PauseReason, api?: PaseoApi) {
    if (!current(j)) return;
    cancel(j.id);
    await reportPause(j, reason, api);
  }
  async function processJob(api: PaseoApi, j: Job, read: Backend["read"]) {
    const h = api.agents.ref(j.id);
    async function check() {
      const a = (await h.refresh())?.agent;
      if (!current(j)) return;
      if (a && eligible(a, j)) return a;
      cancel(j.id);
      if (a?.metadata?.[enabled] === j.token && a.metadata[waiting])
        await h.setMetadata({ [waiting]: null });
    }
    if (!(await check())) return;
    const quota = await read();
    const a = await check();
    if (!a) return;
    // 同一轮额度内，网关仍报错时不重复发送。下次真实重置后可再次续跑。
    if (quota.ready && (j.reset || a.metadata?.[retried] !== j.token)) {
      await h.setMetadata({ [waiting]: null, [retried]: j.token });
      if (!(await check())) return;
      cancel(j.id);
      try {
        await h.send("继续", { activeTurnBehavior: "queue" });
      } catch {
        await reportPause(j, "send", api);
      }
    } else if (quota.next && quota.next > Date.now()) {
      j.at = quota.next + resetDelay;
      j.reset = true;
      j.snapshot = quota.snapshot;
      save();
      await h.setMetadata({ [waiting]: j.at });
    } else await pause(j, "reset", api);
  }
  async function wake(passive = false) {
    if (stopped) return;
    const changes = new Map<Job, Availability>();
    const now = Date.now();
    if (passive) {
      if (!io.cacheFile) return;
      let updated = false;
      try {
        const cache = readCache(io.cacheFile, now);
        for (const j of jobs.values()) {
          if (!j.reset || !j.snapshot || busy.has(j)) continue;
          const update = revised(j.snapshot, cache, now);
          if (!update) continue;
          if (
            !update.ready &&
            update.next &&
            update.next + resetDelay === j.at
          ) {
            // 只有缓存读数变化时，无需连接 Paseo 或更新按钮。
            j.snapshot = update.snapshot;
            updated = true;
          } else changes.set(j, update);
        }
        if (updated) save();
      } catch {
        return;
      } // 缓存缺失或写入不完整时继续使用原定时器。
    }
    const due = [...jobs.values()].filter(
      (j) => !busy.has(j) && (passive ? changes.has(j) : j.at <= now),
    );
    due.forEach((j) => busy.add(j));
    arm();
    if (!due.length) return;
    try {
      await io.connect(async (api) => {
        let batch: Promise<Availability> | undefined;
        const read = () => (batch ??= io.read());
        await Promise.all(
          due.map((j) =>
            processJob(
              api,
              j,
              passive ? async () => changes.get(j)! : read,
            ).catch(() => (passive ? undefined : pause(j, "read", api))),
          ),
        );
      });
    } catch {
      if (passive) return;
      await Promise.all(due.map((j) => pause(j, "connect")));
    } finally {
      due.forEach((j) => busy.delete(j));
      arm();
      if (dirty && !busy.size) {
        dirty = false;
        queueMicrotask(cacheChanged);
      }
    }
  }
  arm();
  return {
    cancel,
    wake,
    stop() {
      stopped = true;
      unwatch?.();
      clearTimeout(timer);
    },
    add(job: Omit<Job, "reset">) {
      const prior = jobs.get(job.id);
      if (
        stopped ||
        (prior?.token === job.token && prior.userAt === job.userAt)
      )
        return;
      jobs.set(job.id, { ...job, reset: false });
      save();
    },
  };
}
