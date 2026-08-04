import { test } from "node:test";
import assert from "node:assert";
import { homedir } from "node:os";
import { join } from "node:path";
import { paths, readConfig, writeConfig, isInstalled } from "../config.js";

test("paths()는 홈폴더 기준으로 경로를 만든다", () => {
  delete process.env.SBS_CLAUDE_HOME;
  const p = paths();
  assert.strictEqual(p.home, homedir());
  assert.strictEqual(p.claudeHome, join(homedir(), ".claude"));
  assert.strictEqual(p.codexHome, join(homedir(), ".codex"));
});

test("SBS_CLAUDE_HOME으로 클로드 설정 위치를 갈아끼울 수 있다", () => {
  // 테스트가 진짜 사용자 설정(~/.claude)을 건드리지 않게 하는 안전장치다
  process.env.SBS_CLAUDE_HOME = join(homedir(), "___테스트용___");
  assert.strictEqual(paths().claudeHome, join(homedir(), "___테스트용___"));
  delete process.env.SBS_CLAUDE_HOME;
});

test("설정 파일이 없으면 readConfig는 null", () => {
  process.env.SBS_CONFIG = join(homedir(), "___없는파일___.json");
  assert.strictEqual(readConfig(), null);
  assert.strictEqual(isInstalled(), false);
});

test("쓰고 읽으면 같은 값이 나온다", () => {
  const tmp = join(process.env.TEMP || homedir(), "sbs-test-config.json");
  process.env.SBS_CONFIG = tmp;
  writeConfig({ vaultPath: homedir() });
  assert.strictEqual(readConfig().vaultPath, homedir());
  assert.strictEqual(isInstalled(), true);  // homedir()은 실제로 있는 폴더
});
