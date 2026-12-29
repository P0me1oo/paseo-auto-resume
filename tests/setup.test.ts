import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findMagpie, setupStatus } from "../server/setup.ts";
import { notice, noticeLanguage } from "../server/notices.ts";

test("优先使用本人安装的 Magpie，忽略相对路径、目录和不可执行文件", (t) => {
  const home = mkdtempSync(join(tmpdir(), "resume-setup-"));
  t.after(() => rmSync(home, { recursive: true }));
  const local = join(home, ".local/bin");
  const fallback = join(home, "bin");
  mkdirSync(local, { recursive: true });
  mkdirSync(fallback);
  assert.equal(findMagpie(home, ".:bin:"), null);
  writeFileSync(join(fallback, "magpie"), "", { mode: 0o700 });
  const path = join(local, "magpie");
  mkdirSync(path);
  assert.equal(findMagpie(home, fallback), join(fallback, "magpie"));
  rmSync(path, { recursive: true });
  writeFileSync(path, "", { mode: 0o600 });
  assert.equal(findMagpie(home, fallback), join(fallback, "magpie"));
  assert.equal(findMagpie(home, ""), null);
  rmSync(path);
  writeFileSync(path, "", { mode: 0o700 });
  assert.equal(findMagpie(home, fallback), path);
});

test("开启前检查不执行 Magpie，缺失程序和无效连接分别提示", (t) => {
  const home = mkdtempSync(join(tmpdir(), "resume-host-"));
  const old = { HOME: process.env.HOME, PATH: process.env.PATH };
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(home, { recursive: true });
  });
  process.env.HOME = home;
  process.env.PATH = home;
  assert.equal(setupStatus(home), "missingMagpie");
  writeFileSync(join(home, "magpie"), "", { mode: 0o700 });
  assert.equal(setupStatus(home), "missingSocket");
  for (const ownerEndpoint of ["127.0.0.1:6767", join(home, "magpie")]) {
    writeFileSync(
      join(home, "worker-owner-endpoint.json"),
      JSON.stringify({ ownerEndpoint }),
    );
    assert.equal(setupStatus(home), "missingSocket");
  }
});

test("英文任务使用英文提醒，旧记录沿用中文", () => {
  assert.equal(noticeLanguage("en"), "en");
  assert.match(notice("history", "en").body, /last turn/);
  assert.equal(notice("send").title, "自动续跑已暂停");
  assert.equal(noticeLanguage(undefined), "zh-CN");
});
