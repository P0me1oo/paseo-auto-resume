const notices = {
  "zh-CN": {
    title: "自动续跑已暂停",
    history: "无法检查上次中断，请手动确认。",
    send: "发送失败，请手动继续。",
    reset: "无法确认下次可用时间，请检查 Magpie 后手动继续。",
    read: "无法读取额度或会话状态，请手动继续。",
    connect: "无法连接本机 Paseo，请手动继续。",
  },
  en: {
    title: "Auto-resume paused",
    history:
      "Could not check the last turn. Review the chat before continuing.",
    send: "The follow-up failed. Continue manually.",
    reset: "No reset time was available. Check Magpie and continue manually.",
    read: "Could not read the quota or chat status. Continue manually.",
    connect: "Could not connect to the local Paseo daemon. Continue manually.",
  },
};

export type Language = keyof typeof notices;
export type PauseReason = Exclude<keyof typeof notices.en, "title">;

// 旧版本启用的会话和待处理记录没有语言字段。
export function noticeLanguage(value: unknown): Language {
  return value === "en" ? "en" : "zh-CN";
}

export function notice(reason: PauseReason, language?: Language) {
  const text = notices[noticeLanguage(language)];
  return { title: text.title, body: text[reason] };
}
