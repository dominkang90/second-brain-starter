import { test } from "node:test";
import assert from "node:assert";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseFront, diagnose, localDate, 태그목록 } from "../diagnose.js";

// 일부러 망가뜨린 가짜 위키를 만든다
function 가짜위키() {
  const root = mkdtempSync(join(tmpdir(), "wl-"));
  for (const d of ["wiki/개념", "wiki/요약", "raw/articles"]) mkdirSync(join(root, d), { recursive: true });

  // 정상 페이지. 갑을 가리킨다
  writeFileSync(join(root, "wiki/개념/갑.md"),
    "---\ntitle: 갑\ntags: [공통]\nsources: [\"어딘가\"]\nupdated: 2026-08-01\n---\n\n## 내용\n있음\n", "utf8");

  // 끊긴 링크 1건 + 빈 섹션 1건 + 출처 없음
  writeFileSync(join(root, "wiki/개념/을.md"),
    "---\ntitle: 을\ntags: [공통]\nupdated: 2026-08-01\n---\n\n[[갑]]을 보고 [[없는페이지]]도 본다\n\n## 빈칸\n\n## 다음\n내용 있음\n", "utf8");

  // 고아 페이지 (아무도 안 가리킴) + 외톨이 태그
  writeFileSync(join(root, "wiki/요약/병.md"),
    "---\ntitle: 병\ntags: [혼자만쓰는태그]\nsources: [\"어딘가\"]\nupdated: 2026-08-01\n---\n\n내용\n", "utf8");

  // 목차: 병이 빠져 있다
  writeFileSync(join(root, "wiki/index.md"), "# 목차\n- [[갑]]\n- [[을]]\n", "utf8");

  // 태그 없는 raw
  writeFileSync(join(root, "raw/articles/정.md"), "---\ntitle: 정\n---\n\n원본\n", "utf8");
  // 머릿말이 아예 없는 raw
  writeFileSync(join(root, "raw/articles/무.md"), "머릿말 없는 파일\n", "utf8");

  return root;
}

test("머릿말이 없으면 fm이 null이다", () => {
  assert.strictEqual(parseFront("그냥 글\n").fm, null);
});

test("여러 줄로 이어진 값도 한 항목으로 읽는다", () => {
  // sources가 여러 줄이면 다음 키 값으로 딸려 들어가면 안 된다
  const t = "---\nsources: [\"가\",\n  \"나\"]\nverified:\n---\n본문\n";
  const { fm } = parseFront(t);
  assert.ok(fm.sources.includes("나"), "이어진 줄을 sources에 합쳐야 한다");
  assert.strictEqual(fm.verified, "", "verified는 비어 있어야 한다");
});

test("parseFront가 리스트형 tags를 인라인과 같은 태그 목록으로 읽는다", () => {
  // 웹 클리퍼가 실제로 이렇게 쓴다: 값 줄은 비고, 딸린 줄이 "- 항목"이다.
  const 리스트형 = '---\ntitle: "옵시디언 사용법"\ntags:\n  - "raw"\n  - "article"\n---\n본문\n';
  const 인라인 = '---\ntitle: "옵시디언 사용법"\ntags: [raw, article]\n---\n본문\n';
  const a = parseFront(리스트형).fm;
  const b = parseFront(인라인).fm;
  assert.deepStrictEqual(태그목록(a.tags), ["raw", "article"], "리스트형에서 쓰레기 없이 두 태그가 나와야 한다");
  assert.deepStrictEqual(태그목록(a.tags), 태그목록(b.tags), "리스트형과 인라인의 결과가 같아야 한다");
});

test("리스트형 tags 파일도 진단에서 정상 태그로 잡힌다 (쓰레기 문자열이 안 생긴다)", () => {
  const root = mkdtempSync(join(tmpdir(), "wl5-"));
  mkdirSync(join(root, "raw", "articles"), { recursive: true });
  writeFileSync(join(root, "raw/articles/클립.md"), [
    "---",
    'title: "옵시디언 사용법"',
    'type: "article"',
    "author:",
    '  - "[[이랜서]]"',
    "published: 2026-02-24",
    "tags:",
    '  - "raw"',
    '  - "article"',
    "---",
    "",
    "본문",
    "",
  ].join("\n"), "utf8");
  const d = diagnose(root);
  const 모든태그 = d.상세.외톨이태그.join(" ") + " " + d.상세.합칠태그.join(" ");
  assert.ok(!모든태그.includes(" - "), "리스트 찌꺼기가 태그 이름에 섞이면 안 된다: " + 모든태그);
});

test("끊긴 링크를 찾는다", () => {
  const d = diagnose(가짜위키());
  assert.strictEqual(d.수치.끊긴링크, 1);
  assert.ok(d.상세.끊긴링크[0].includes("없는페이지"));
});

test("아무도 안 가리키는 페이지를 찾는다", () => {
  const d = diagnose(가짜위키());
  // 을도 병도 어느 페이지 본문에서도 링크되지 않는다(목차에만 있음) — 둘 다 고아다
  assert.deepStrictEqual(d.상세.고아페이지, ["을", "병"]);
});

test("목차에 빠진 페이지를 찾는다", () => {
  const d = diagnose(가짜위키());
  assert.deepStrictEqual(d.상세.목차누락, ["병"]);
});

test("빈 섹션을 찾는다", () => {
  const d = diagnose(가짜위키());
  assert.strictEqual(d.수치.빈섹션, 1);
  assert.ok(d.상세.빈섹션[0].includes("빈칸"));
});

test("출처 없는 페이지를 찾는다", () => {
  const d = diagnose(가짜위키());
  assert.deepStrictEqual(d.상세.출처없음, ["을"]);
});

test("태그 없는 파일과 머릿말 없는 파일을 따로 센다", () => {
  const d = diagnose(가짜위키());
  assert.strictEqual(d.수치.태그없는파일, 1, "정.md 하나");
  assert.strictEqual(d.수치.머릿말없음, 1, "무.md 하나");
});

test("한 번만 쓰인 태그를 찾는다", () => {
  const d = diagnose(가짜위키());
  assert.ok(d.상세.외톨이태그.includes("혼자만쓰는태그"));
  assert.ok(!d.상세.외톨이태그.includes("공통"), "두 번 쓰인 건 외톨이가 아니다");
});

test("아무것도 쓰지 않는다", () => {
  const root = 가짜위키();
  const 전 = 파일목록(root);
  diagnose(root);
  assert.deepStrictEqual(파일목록(root), 전, "진단은 파일을 만들거나 고치면 안 된다");
});

test("localDate는 YYYY-MM-DD 모양을 낸다", () => {
  assert.match(localDate(new Date(2026, 7, 9)), /^\d{4}-\d{2}-\d{2}$/);
  assert.strictEqual(localDate(new Date(2026, 7, 9)), "2026-08-09");
});

test("localDate는 UTC가 아니라 현지 날짜를 쓴다", () => {
  // 2026-01-01 20:00 UTC는 서울(UTC+9)에선 이미 2026-01-02 05:00이다.
  // toISOString()(UTC 기준)으로 자르면 "2026-01-01"이 나와 하루가 밀린다 —
  // 실제로 겪은 버그(한국 새벽엔 어제 보고서를 덮어씀)를 그대로 재현해서 확인한다.
  const 전 = process.env.TZ;
  process.env.TZ = "Asia/Seoul";
  try {
    const d = new Date("2026-01-01T20:00:00Z");
    assert.strictEqual(d.toISOString().slice(0, 10), "2026-01-01", "UTC 자르기는 여전히 1일이어야 한다(대조군)");
    assert.strictEqual(localDate(d), "2026-01-02", "현지(서울) 날짜는 2일이어야 한다");
  } finally {
    if (전 === undefined) delete process.env.TZ; else process.env.TZ = 전;
  }
});

// 폴더 안 모든 파일의 경로와 내용을 모은다 (진단 전후 비교용)
function 파일목록(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const p = join(dir, e.name);
    if (e.isDirectory()) 파일목록(p, out);
    else out.push(p + "::" + readFileSync(p, "utf8"));
  }
  return out;
}
