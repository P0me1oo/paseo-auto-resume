import {
  useAgent,
  useAgents,
  useRpc,
  usePaseo,
  useTranslation,
  type PluginClientContext,
  type PluginComposerPillItemProps,
  type PluginWorkspaceRowBadgeItemProps,
} from "@getpaseo/plugin/client";
import { ComposerPill, WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import { useEffect } from "react";
import { waitingForReset } from "./client/waiting.ts";
import { messages } from "./client/messages.ts";
import { checkHistory, checkSetup } from "./shared/check.ts";
import { enabled, waiting, retried, pending, language } from "./shared/keys.ts";

function control(
  on: boolean,
  at: unknown,
  {
    t,
    locale,
  }: ReturnType<typeof useTranslation<typeof messages.resources.en>>,
) {
  if (!on) return { icon: "Play", label: t("action") };
  if (at === "unknown") return { icon: "CircleAlert", label: t("paused") };
  if (typeof at === "number") {
    const time = new Date(at).toLocaleTimeString(locale, {
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
    });
    return { icon: "Clock", label: t("scheduled", { time }) };
  }
  return { icon: "Pause", label: t("active") };
}

function patch(value: boolean, locale: string) {
  const token = value ? Date.now().toString(36) : null;
  return {
    [enabled]: token,
    [language]: value ? (locale.startsWith("zh") ? "zh-CN" : "en") : null,
    [pending]: token ?? "off",
    [waiting]: null,
    [retried]: null,
  };
}

function ResumePill({ agentId }: PluginComposerPillItemProps) {
  const state = useAgent(agentId, ({ provider, metadata }) =>
    provider === "codex"
      ? {
          on: typeof metadata[enabled] === "string",
          at: metadata[waiting],
          request: metadata[pending],
        }
      : null,
  );
  const paseo = usePaseo();
  const translation = useTranslation(messages);
  const { t, locale } = translation;
  const setup = useRpc(checkSetup);
  const check = useRpc(checkHistory);
  const request = state?.request;
  const checkFailed = t("checkFailed");
  useEffect(() => {
    if (typeof request !== "string") return;
    void check({ id: agentId, token: request }).catch(() =>
      console.warn(checkFailed),
    );
  }, [request, agentId, check, checkFailed]);
  if (!state) return null;
  const { on } = state;
  return (
    <ComposerPill
      {...control(on, state.at, translation)}
      title={on ? t("disable") : t("enable")}
      onPress={async () => {
        if (!on) {
          const status = await setup({});
          if (status !== "ok") throw Error(t(status));
        }
        await paseo.agents.ref(agentId).setMetadata(patch(!on, locale));
      }}
    />
  );
}

function WaitingBadge({ host, workspaceId }: PluginWorkspaceRowBadgeItemProps) {
  const { t } = useTranslation(messages);
  const agents = useAgents({
    where: (agent) => waitingForReset(agent, host.id, workspaceId),
  });
  if (!agents.length) return null;
  return <WorkspaceRowBadge icon="Clock" label={t("waiting")} tone="info" />;
}

export default function contribute(client: PluginClientContext) {
  const removePill = client.addComposerPillItem({
    id: "resume-status",
    title: messages.message("action"),
    Component: ResumePill,
  });
  const removeBadge = client.addWorkspaceRowBadgeItem({
    id: "quota-waiting",
    title: messages.message("waiting"),
    icon: "Clock",
    Component: WaitingBadge,
  });
  return async () => {
    await removeBadge();
    await removePill();
  };
}
