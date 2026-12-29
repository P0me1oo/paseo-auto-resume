import { defineTranslations } from "@getpaseo/plugin/client";

export const messages = defineTranslations({
  resources: {
    en: {
      action: "Auto-resume",
      active: "Auto-resume on",
      enable: "Enable auto-resume",
      disable: "Disable auto-resume",
      scheduled: "Resume at {{time}}",
      paused: "Check auto-resume",
      waiting: "Waiting for quota reset",
      missingMagpie:
        "Magpie was not found. Install it on the Paseo host or add it to the daemon’s PATH.",
      missingSocket:
        "Auto-resume needs a local Paseo socket. Check the daemon’s PASEO_HOME.",
      checkFailed: "Could not check the last turn for a quota error.",
    },
    "zh-CN": {
      action: "自动续跑",
      active: "续跑已开",
      enable: "开启自动续跑",
      disable: "关闭自动续跑",
      scheduled: "{{time}} 续跑",
      paused: "续跑等待确认",
      waiting: "等待额度重置中",
      missingMagpie:
        "未找到可执行的 Magpie。请在 Paseo 主机安装，或将其加入后台进程的 PATH。",
      missingSocket:
        "自动续跑需要本机 Paseo 套接字，请检查后台进程的 PASEO_HOME。",
      checkFailed: "无法检查最近一次额度中断。",
    },
  },
});
