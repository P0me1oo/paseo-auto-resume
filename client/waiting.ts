import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import { enabled, waiting } from "../shared/keys.ts";

type Agent = Pick<
  PluginAgentSnapshot,
  | "hostId"
  | "workspaceId"
  | "provider"
  | "background"
  | "status"
  | "attentionReason"
  | "metadata"
>;

export function waitingForReset(
  agent: Agent,
  hostId: string,
  workspaceId: string,
) {
  if (
    agent.hostId !== hostId ||
    agent.workspaceId !== workspaceId ||
    agent.provider !== "codex" ||
    agent.background ||
    agent.status === "running" ||
    agent.status === "initializing" ||
    agent.attentionReason === "permission"
  )
    return false;

  const at = agent.metadata[waiting];
  return (
    typeof agent.metadata[enabled] === "string" &&
    typeof at === "number" &&
    Number.isFinite(at) &&
    at > Date.now()
  );
}
