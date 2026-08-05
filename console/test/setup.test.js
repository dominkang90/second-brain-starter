import { test } from "node:test";
import assert from "node:assert";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

// ⚠️ setup.js를 불러오기 **전에** 설정 위치를 임시 폴더로 돌려놓는다.
// 이게 없으면 테스트가 사용자의 진짜 ~/.claude/skills/wiki/SKILL.md를 덮어쓴다.
process.env.SBS_CLAUDE_HOME = mkdtempSync(join(tmpdir(), "sbs-claude-"));
process.env.SBS_CONFIG = join(mkdtempSync(join(tmpdir(), "sbs-cfg-")), "config.json");

const { checkEnvironment, planInstall, runInstall } = await import("../setup.js");

test("환경 점검은 항목마다 ok와 안내를 준다", async () => {
  const rows = await checkEnvironment();
  assert.ok(rows.length >= 2);
  for (const r of rows) {
    assert.ok(typeof r.key === "string" && r.label.length > 0);
    assert.strictEqual(typeof r.ok, "boolean");
  }
});

test("빈 폴더에 새로 만들기 계획을 세운다", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "sbs-")), "WIKI");
  const p = planInstall({ vaultPath: dir, mode: "create" });
  assert.strictEqual(p.ok, true);
  assert.ok(p.files.length > 5, "만들 파일이 목록에 있어야 한다");
});

test("비어 있지 않은 폴더에 새로 만들기는 막는다", () => {
  const dir = mkdtempSync(join(tmpdir(), "sbs-"));
  writeFileSync(join(dir, "이미있음.txt"), "x");
  const p = planInstall({ vaultPath: dir, mode: "create" });
  assert.strictEqual(p.ok, false);
  assert.match(p.error, /비어 있지 않/);
});

test("연결만 하기는 파일을 안 만든다", () => {
  const dir = mkdtempSync(join(tmpdir(), "sbs-"));
  const p = planInstall({ vaultPath: dir, mode: "connect" });
  assert.strictEqual(p.ok, true);
  assert.strictEqual(p.files.length, 0);
});

test("실제로 만들면 뼈대가 생긴다", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "sbs-")), "WIKI");
  const r = await runInstall({ vaultPath: dir, mode: "create", withGit: false, withShortcuts: false });
  assert.strictEqual(r.ok, true);
  assert.ok(existsSync(join(dir, "CLAUDE.md")));
  assert.ok(existsSync(join(dir, "wiki", "index.md")));
  assert.ok(existsSync(join(dir, ".claude", "skills", "ingest", "SKILL.md")));
});

test("창구 스킬은 임시 폴더에 쓰이고 볼트 경로가 박힌다", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "sbs-")), "WIKI");
  await runInstall({ vaultPath: dir, mode: "create", withGit: false, withShortcuts: false });
  const 창구 = join(process.env.SBS_CLAUDE_HOME, "skills", "wiki", "SKILL.md");
  assert.ok(existsSync(창구), "창구 스킬이 임시 폴더에 만들어져야 한다");
  const t = readFileSync(창구, "utf8");
  assert.ok(t.includes(dir), "볼트 경로가 박혀야 한다");
  assert.ok(!t.includes("{{VAULT}}"), "자리표시자가 남아 있으면 안 된다");
});

test("이미 있던 창구 스킬은 덮어쓰기 전에 백업한다", async () => {
  // 이미 자기 위키 창구를 쓰던 사람의 파일을 말없이 날리면 안 된다.
  const 창구 = join(process.env.SBS_CLAUDE_HOME, "skills", "wiki", "SKILL.md");
  mkdirSync(dirname(창구), { recursive: true });
  writeFileSync(창구, "내가 원래 쓰던 창구", "utf8");

  const dir = join(mkdtempSync(join(tmpdir(), "sbs-")), "WIKI");
  await runInstall({ vaultPath: dir, mode: "create", withGit: false, withShortcuts: false });

  const 백업 = 창구 + ".백업";
  assert.ok(existsSync(백업), "백업 파일이 있어야 한다");
  assert.strictEqual(readFileSync(백업, "utf8"), "내가 원래 쓰던 창구");
});
