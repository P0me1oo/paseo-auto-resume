import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { localEndpoint } from "./local.ts";

export function findMagpie(home = homedir(), path = process.env.PATH ?? "") {
  for (const dir of [join(home, ".local/bin"), ...path.split(delimiter)]) {
    if (!isAbsolute(dir)) continue;
    const file = join(dir, "magpie");
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {
      // 继续检查其余目录，不从工作区执行同名文件。
    }
  }
  return null;
}

export function setupStatus(home: string) {
  if (!findMagpie()) return "missingMagpie";
  try {
    localEndpoint(home);
    return "ok";
  } catch {
    return "missingSocket";
  }
}
