import { test } from "node:test";
import assert from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const V = join(ROOT, "templates", "vault");

test("위키 뼈대에 필요한 파일이 다 있다", () => {
  const 필수 = [
    "CLAUDE.md", "AGENTS.md",
    "raw/CLAUDE.md", "wiki/CLAUDE.md", "Output/CLAUDE.md",
    "wiki/index.md", "wiki/log.md", "wiki/decisions.md",
    ".claude/skills/ingest/SKILL.md",
    ".claude/skills/query/SKILL.md",
    ".claude/skills/lint/SKILL.md",
  ];
  for (const f of 필수) {
    assert.ok(existsSync(join(V, f)), `없음: ${f}`);
  }
});

test("하위 폴더가 git에 살아남게 .gitkeep이 들어 있다", () => {
  // git은 빈 폴더를 저장하지 않는다. 받는 사람 PC에서 폴더가 통째로
  // 사라지지 않도록, 비어 있는 폴더마다 표식 파일을 하나씩 둔다.
  const 폴더 = [
    "raw/articles", "raw/videos", "raw/books", "raw/podcasts",
    "raw/research", "raw/journal", "raw/meetings", "raw/assets", "raw/콘텐츠기획",
    "wiki/개념", "wiki/요약", "wiki/인사이트", "wiki/콘텐츠아이디어",
    "Output/유튜브", "Output/인스타그램", "Output/스레드_링크드인", "Output/앱", "Output/_템플릿",
  ];
  for (const d of 폴더) {
    assert.ok(existsSync(join(V, d, ".gitkeep")), `표식 없음: ${d}`);
  }
});

test("개인 맥락은 빈칸으로 남아 있다", () => {
  const t = readFileSync(join(V, "CLAUDE.md"), "utf8");
  assert.ok(t.includes("(여기를 채우세요"), "채우라는 안내가 없다");
});

test("창구 스킬은 경로가 자리표시자다", () => {
  const t = readFileSync(join(ROOT, "templates", "router-skill", "SKILL.md"), "utf8");
  assert.ok(t.includes("{{VAULT}}"), "{{VAULT}} 자리표시자가 없다");
  assert.ok(t.includes("{{CONSOLE}}"), "{{CONSOLE}} 자리표시자가 없다");
  assert.ok(!t.includes("C:\\Users"), "실제 경로가 남아 있다");
});
