import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const checkSetup = defineRpc({
  name: "resume.check-setup",
  input: z.object({}),
  output: z.enum(["ok", "missingMagpie", "missingSocket"]),
});

export const checkHistory = defineRpc({
  name: "resume.check-history",
  input: z.object({ id: z.string().min(1), token: z.string().min(1) }),
  output: z.boolean(),
});
