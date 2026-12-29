import { createHostClient, parseHostTarget } from "@getpaseo/client/node";
import { createPaseoApi, type PaseoApi } from "@getpaseo/client";
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export function localEndpoint(home: string): string {
  const { ownerEndpoint } = JSON.parse(
    readFileSync(join(home, "worker-owner-endpoint.json"), "utf8"),
  );
  const target = parseHostTarget(ownerEndpoint);
  if (
    target.kind !== "socket" ||
    !target.socketPath ||
    !statSync(target.socketPath).isSocket()
  )
    throw Error("需要本机 Paseo 套接字");
  return ownerEndpoint;
}

// 0.22.4 的事件上下文只在回调期间有效。定时器通过本机 Paseo 的套接字连接。
export async function localSession(
  home: string,
  run: (api: PaseoApi) => Promise<void>,
) {
  const ownerEndpoint = localEndpoint(home);
  const client = createHostClient(ownerEndpoint, {
    clientId: "cid_" + randomUUID(),
    clientType: "cli",
    appVersion: "0.22.4",
    reconnect: { enabled: false },
    connectTimeoutMs: 5000,
  });
  try {
    await client.connect();
    await run(createPaseoApi(client));
  } finally {
    await client.close();
  }
}
