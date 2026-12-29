import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { findMagpie } from "./setup.ts";

type Window = {
  notReadSince?: string;
  remaining?: number;
  used?: number;
  resetsAt?: string;
  unlimited?: boolean;
};
export type Account = {
  user?: string;
  readAt?: string;
  held?: boolean;
  readError?: string;
  provider: string;
  error?: string;
  disabled?: boolean;
  windows?: Window[];
};
export type Reading = { time: number; next: number | null; ready: boolean };
export type Snapshot = Record<string, Reading>;
export type Availability = {
  ready: boolean;
  next: number | null;
  snapshot?: Snapshot;
};

export function availability(accounts: Account[], now: number): Availability {
  let ready = false,
    next = Infinity;
  for (const account of accounts) {
    if (
      account.provider !== "codex" ||
      account.disabled ||
      account.error ||
      !account.windows?.length
    )
      continue;
    let at = 0;
    for (const w of account.windows) {
      if (w.notReadSince) {
        at = Infinity;
        break;
      }
      if (w.unlimited) continue;
      const left =
        typeof w.remaining === "number"
          ? w.remaining
          : typeof w.used === "number"
            ? 100 - w.used
            : NaN;
      if (left > 0) continue;
      const reset = Date.parse(w.resetsAt ?? "");
      if (!Number.isFinite(left) || !(reset > now)) {
        at = Infinity;
        break;
      }
      at = Math.max(at, reset);
    }
    if (at === 0) {
      if (!account.held && !account.readError) ready = true;
    } else next = Math.min(next, at);
  }
  return { ready, next: Number.isFinite(next) ? next : null };
}

export function quotaError(message: string, code = "") {
  return (
    /^(usage_?limit_?exceeded|workspace_owner_credits_depleted|insufficient_quota)$/i.test(
      code,
    ) ||
    /\b(usage_?limit_?exceeded|workspace_owner_credits_depleted|insufficient_quota|workspace is out of credits|you.ve hit your usage limit|usage limit (?:reached|exceeded))\b|额度(?:已耗尽|不足)/i.test(
      message,
    )
  );
}

export function sharedRead(read: () => Promise<Availability>) {
  let active: Promise<Availability> | undefined;
  let until = 0;
  return () => {
    if (active && Date.now() < until) return active;
    until = Infinity;
    active = read().then(
      (quota) => {
        until = Date.now() + 2500;
        return quota;
      },
      (error) => {
        active = undefined;
        throw error;
      },
    );
    return active;
  };
}

export const readQuota = sharedRead(async () => {
  const executable = findMagpie();
  if (!executable) throw Error("Magpie is not available");
  const { stdout } = await promisify(execFile)(
    executable,
    ["quota", "codex", "--json"],
    { timeout: 18000 },
  );
  return report(JSON.parse(stdout), Date.now());
});

// Paseo 有时把系统错误单独放在没有轮次编号的记录中，之后还可能追加配置警告。
export function historyFailure(
  entries: {
    timestamp: string;
    turnId?: string | null;
    item: { type: string; text?: string; message?: string };
  }[],
  userAt: string | null,
  turnId?: string | null,
) {
  for (const entry of [...entries].reverse()) {
    const { item } = entry;
    if (item.type === "notification") {
      if (
        /cancell?ed|interrupted|stopped by user|手动停止|已取消|已中断/i.test(
          item.message ?? "",
        )
      )
        return;
      continue;
    }
    if (turnId !== undefined && entry.turnId && entry.turnId !== turnId) return;
    if (!afterLastMessage(entry, userAt)) return;
    if (
      item.type === "assistant_message" &&
      item.text?.startsWith("[System Error]") &&
      quotaError(item.text)
    )
      return entry;
    return;
  }
}

export function afterLastMessage(
  entry: { timestamp: string },
  userAt: string | null,
) {
  return !userAt || Date.parse(entry.timestamp) >= Date.parse(userAt);
}

export function accountKey(user: string) {
  return createHash("sha256").update(user.toLowerCase()).digest("hex");
}
export function report(accounts: Account[], now: number): Availability {
  const snapshot: Snapshot = {};
  for (const a of accounts) {
    if (a.provider !== "codex" || !a.user || a.disabled || a.error) continue;
    // 读取失败时的旧余额不可用，但仍可接受该账号后续成功的缓存刷新。
    snapshot[accountKey(a.user)] = { ...availability([a], now), time: now };
  }
  return { ...availability(accounts, now), snapshot };
}
