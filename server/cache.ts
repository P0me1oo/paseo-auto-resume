import { watch, readFileSync, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";
import {
  accountKey,
  availability,
  type Account,
  type Availability,
  type Snapshot,
} from "./quota.ts";

// Magpie 用临时文件替换 quotas.json。监听父目录，避免第一次替换后丢失事件。
export function watchCache(path: string, changed: () => void) {
  let watcher: FSWatcher | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    clearTimeout(timer);
    watcher?.close();
  };
  try {
    watcher = watch(dirname(path), { persistent: false }, (_, name) => {
      if (name && name !== basename(path)) return;
      if (!timer)
        timer = setTimeout(() => {
          timer = undefined;
          changed();
        }, 300);
    });
    watcher.on("error", () => {
      close();
      console.warn("额度监听中断，保留定时检查");
    });
  } catch {
    console.warn("无法监听 Magpie 缓存，保留定时检查");
  }
  return close;
}

export function readCache(path: string, now: number): Snapshot {
  const records: Record<string, { at: string; quota: Account }> = JSON.parse(
    readFileSync(path, "utf8"),
  );
  const readings: Snapshot = {};
  for (const row of Object.values(records)) {
    const a = row?.quota;
    if (
      a?.provider !== "codex" ||
      !a.user ||
      a.disabled ||
      a.error ||
      a.readError
    )
      continue;
    const time = Date.parse(a.readAt || row.at);
    if (!Number.isFinite(time) || time > now + 1000 || time < now - 120000)
      continue;
    const state = availability([a], now);
    const key = accountKey(a.user);
    if (
      (state.ready || state.next) &&
      (!readings[key] || time > readings[key].time)
    )
      readings[key] = { ...state, time };
  }
  return readings;
}

// 保留未被本次刷新覆盖的账号。只有从不可用变为可用才提前发送。
export function revised(
  base: Snapshot,
  cache: Snapshot,
  now: number,
): Availability | undefined {
  const snapshot = { ...base };
  let ready = false,
    changed = false,
    next = Infinity;
  for (const [key, old] of Object.entries(base)) {
    const fresh = cache[key];
    if (fresh && fresh.time > old.time) {
      // 同一重置时间也要推进读取时间，避免较旧的可用余额随后覆盖它。
      snapshot[key] = fresh;
      changed = true;
      if (fresh.ready && !old.ready) ready = true;
    }
    const at = snapshot[key].next;
    if (at) next = Math.min(next, at);
  }
  if (!changed || (!ready && (!Number.isFinite(next) || next <= now))) return;
  return { ready, next: Number.isFinite(next) ? next : null, snapshot };
}
