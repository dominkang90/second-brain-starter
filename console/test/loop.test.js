import { test } from "node:test";
import assert from "node:assert";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { saveReport, lastReports } from "../loop.js";

function 빈볼트() {
  const root = mkdtempSync(join(tmpdir(), "wl2-"));
  mkdirSync(join(root, "wiki", "점검"), { recursive: true });
  return root;
}

function 보고서쓰기(root, 날짜, 수치) {
  const 줄 = Object.entries(수치).map(([k, v]) => `${k}: ${v}`).join("\n");
  writeFileSync(join(root, "wiki", "점검", `${날짜}.md`),
    `---\ntitle: 위키 점검 ${날짜}\ntype: 점검\ncreated: ${날짜}\n${줄}\n---\n\n본문\n`, "utf8");
}

test("보고서를 파일로 남긴다", () => {
  const root = 빈볼트();
  const 결과 = { 기준: { 위키: 2, raw: 1, 날짜: "2026-08-08" },
                수치: { 끊긴링크: 3, 고아페이지: 1 },
                상세: { 끊긴링크: ["가 → [[나]]", "가 → [[다]]", "라 → [[마]]"], 고아페이지: ["바"] } };
  const r = saveReport(root, 결과);
  assert.strictEqual(r.ok, true);
  const t = readFileSync(r.file, "utf8");
  assert.ok(t.includes("끊긴링크: 3"), "머릿말에 숫자가 있어야 한다");
  assert.ok(t.includes("가 → [[나]]"), "본문에 상세가 있어야 한다");
});

test("지난 보고서와 비교해 증감을 낸다", () => {
  const root = 빈볼트();
  보고서쓰기(root, "2026-08-01", { 끊긴링크: 5, 고아페이지: 2 });
  const r = saveReport(root, { 기준: { 위키: 2, raw: 1, 날짜: "2026-08-08" },
                               수치: { 끊긴링크: 2, 고아페이지: 2 }, 상세: {} });
  assert.strictEqual(r.비교.끊긴링크.전, 5);
  assert.strictEqual(r.비교.끊긴링크.후, 2);
  assert.strictEqual(r.비교.끊긴링크.증감, -3);
  assert.strictEqual(r.비교.고아페이지.증감, 0);
});

test("첫 보고서면 비교가 비어 있다", () => {
  const r = saveReport(빈볼트(), { 기준: { 위키: 1, raw: 0, 날짜: "2026-08-08" },
                                  수치: { 끊긴링크: 1 }, 상세: {} });
  assert.deepStrictEqual(r.비교, {});
});

test("같은 날 두 번 돌리면 그 날짜 파일을 덮어쓰고, 비교는 그 전 날짜와 한다", () => {
  const root = 빈볼트();
  보고서쓰기(root, "2026-08-01", { 끊긴링크: 9 });
  보고서쓰기(root, "2026-08-08", { 끊긴링크: 5 });
  const r = saveReport(root, { 기준: { 위키: 1, raw: 0, 날짜: "2026-08-08" },
                               수치: { 끊긴링크: 4 }, 상세: {} });
  assert.strictEqual(r.비교.끊긴링크.전, 9, "같은 날 것이 아니라 그 전 보고서와 비교해야 한다");
  assert.strictEqual(r.비교.끊긴링크.후, 4);
});

test("보고서 목록을 최신순으로 준다", () => {
  const root = 빈볼트();
  보고서쓰기(root, "2026-08-01", { 끊긴링크: 5 });
  보고서쓰기(root, "2026-08-08", { 끊긴링크: 2 });
  const 목록 = lastReports(root, 2);
  assert.strictEqual(목록[0].날짜, "2026-08-08");
  assert.strictEqual(목록[0].수치.끊긴링크, 2);
  assert.strictEqual(목록[1].날짜, "2026-08-01");
});

test("점검 폴더가 없으면 만들어 준다", () => {
  const root = mkdtempSync(join(tmpdir(), "wl3-"));
  const r = saveReport(root, { 기준: { 위키: 0, raw: 0, 날짜: "2026-08-08" }, 수치: {}, 상세: {} });
  assert.strictEqual(r.ok, true);
  assert.ok(existsSync(join(root, "wiki", "점검", "2026-08-08.md")));
});

import { readProposal, planTags, applyTags } from "../loop.js";

function 태그볼트() {
  const root = mkdtempSync(join(tmpdir(), "wl4-"));
  mkdirSync(join(root, "raw", "articles"), { recursive: true });
  mkdirSync(join(root, "wiki", "점검"), { recursive: true });
  // 태그가 이미 있는 파일
  writeFileSync(join(root, "raw/articles/가.md"),
    "---\ntitle: 가\ntags: [옛태그]\n---\n\n본문 그대로\n둘째 줄\n", "utf8");
  // 태그가 없는 파일 (머릿말은 있음)
  writeFileSync(join(root, "raw/articles/나.md"),
    "---\ntitle: 나\n---\n\n본문\n", "utf8");
  // 머릿말이 아예 없는 파일 → 건너뛰어야 한다
  writeFileSync(join(root, "raw/articles/다.md"), "머릿말 없음\n", "utf8");
  return root;
}

const 제안예시 = {
  태그: [
    { path: "raw/articles/가.md", tags: ["새태그", "공통"], 왜: "바꿈" },
    { path: "raw/articles/나.md", tags: ["공통"], 왜: "새로 붙임" },
    { path: "raw/articles/다.md", tags: ["안될것"], 왜: "머릿말 없음" },
  ],
  후보: [{ 제목: "소재1", 묶인것: ["가", "나"], 왜지금: "예시" }],
};

test("제안 파일을 읽는다", () => {
  const root = 태그볼트();
  writeFileSync(join(root, "wiki/점검/_제안-2026-08-08.json"), JSON.stringify(제안예시), "utf8");
  const r = readProposal(root, "2026-08-08");
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.태그.length, 3);
  assert.strictEqual(r.후보[0].제목, "소재1");
});

test("제안 파일이 없으면 알려준다", () => {
  const r = readProposal(태그볼트(), "2026-01-01");
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /제안/);
});

test("미리보기는 바뀔 것과 건너뛸 것을 나눈다", () => {
  const r = planTags(태그볼트(), 제안예시);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.바뀔것, 2, "가·나만 바뀐다");
  assert.strictEqual(r.건너뛴것, 1, "머릿말 없는 다는 건너뛴다");
  const 가 = r.항목.find((x) => x.path.endsWith("가.md"));
  assert.strictEqual(가.전, "[옛태그]");
  assert.strictEqual(가.후, "[새태그, 공통]");
});

test("적용하면 머릿말만 바뀌고 본문은 한 글자도 안 바뀐다", () => {
  const root = 태그볼트();
  const 전본문 = readFileSync(join(root, "raw/articles/가.md"), "utf8").split("---")[2];
  const r = applyTags(root, 제안예시);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.적용, 2);
  assert.strictEqual(r.건너뜀, 1);
  const 후 = readFileSync(join(root, "raw/articles/가.md"), "utf8");
  assert.ok(후.includes("tags: [새태그, 공통]"), "태그가 바뀌어야 한다");
  assert.strictEqual(후.split("---")[2], 전본문, "본문은 그대로여야 한다");
});

test("태그가 없던 파일에는 tags 줄을 새로 넣는다", () => {
  const root = 태그볼트();
  applyTags(root, 제안예시);
  const 후 = readFileSync(join(root, "raw/articles/나.md"), "utf8");
  assert.ok(후.includes("tags: [공통]"));
  assert.ok(후.includes("title: 나"), "원래 있던 항목은 남아 있어야 한다");
});

test("머릿말 없는 파일은 손대지 않는다", () => {
  const root = 태그볼트();
  const 전 = readFileSync(join(root, "raw/articles/다.md"), "utf8");
  applyTags(root, 제안예시);
  assert.strictEqual(readFileSync(join(root, "raw/articles/다.md"), "utf8"), 전);
});

// 웹 클리퍼가 실제로 쓰는 YAML 리스트형 머릿말 (tags/author 둘 다 리스트)
function 리스트형볼트() {
  const root = mkdtempSync(join(tmpdir(), "wl4b-"));
  mkdirSync(join(root, "raw", "articles"), { recursive: true });
  mkdirSync(join(root, "wiki", "점검"), { recursive: true });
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
    "## 내용",
    "본문 그대로",
    "",
  ].join("\n"), "utf8");
  return root;
}

const 리스트형제안 = {
  태그: [{ path: "raw/articles/클립.md", tags: ["옵시디언", "raw"], 왜: "정리" }],
  후보: [],
};

test("리스트형 tags 블록 전체를 새 tags 줄로 갈아끼운다 (찌꺼기 줄이 안 남는다)", () => {
  const root = 리스트형볼트();
  const r = applyTags(root, 리스트형제안);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.적용, 1);
  const 후 = readFileSync(join(root, "raw/articles/클립.md"), "utf8");
  assert.ok(후.includes("tags: [옵시디언, raw]"), "새 tags 줄이 들어가야 한다");
  assert.ok(!후.includes('- "raw"'), "옛 리스트 찌꺼기 줄이 남으면 안 된다");
  assert.ok(!후.includes('- "article"'), "옛 리스트 찌꺼기 줄이 남으면 안 된다");
});

test("리스트형 tags를 바꿔도 author: 리스트는 그대로 남는다", () => {
  const root = 리스트형볼트();
  applyTags(root, 리스트형제안);
  const 후 = readFileSync(join(root, "raw/articles/클립.md"), "utf8");
  assert.ok(후.includes("author:"), "author 키가 남아 있어야 한다");
  assert.ok(후.includes('  - "[[이랜서]]"'), "author의 리스트 항목은 건드리면 안 된다");
});

test("리스트형 tags를 바꿔도 본문은 한 글자도 안 바뀐다", () => {
  const root = 리스트형볼트();
  const 전본문 = readFileSync(join(root, "raw/articles/클립.md"), "utf8").split("---")[2];
  applyTags(root, 리스트형제안);
  const 후 = readFileSync(join(root, "raw/articles/클립.md"), "utf8");
  assert.strictEqual(후.split("---")[2], 전본문, "본문은 그대로여야 한다");
});

test("볼트 밖 경로는 거부한다", () => {
  const r = planTags(태그볼트(), { 태그: [{ path: "../바깥.md", tags: ["x"] }] });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /볼트 안/);
});

test("path가 빈 값이면 거부한다 (볼트 뿌리를 파일로 읽다 EISDIR로 죽는 걸 막는다)", () => {
  const r = planTags(태그볼트(), { 태그: [{ path: "", tags: ["x"] }] });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /볼트 안/);
});

test("같은 path가 두 번 오면 조용히 넘어가지 않고 거부한다", () => {
  const r = planTags(태그볼트(), { 태그: [
    { path: "raw/articles/가.md", tags: ["첫번째"] },
    { path: "raw/articles/가.md", tags: ["두번째"] },
  ] });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /여러 번/);
  assert.match(r.error, /가\.md/);
});

import { strayChanges } from "../loop.js";

test("허용 파일만 새로 생겼으면 ok:true", () => {
  const 전 = ["M raw/CLAUDE.md"];
  const 후 = ["M raw/CLAUDE.md", "?? wiki/점검/_제안-2026-08-10.json"];
  const r = strayChanges(전, 후, "2026-08-10");
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.딴것, []);
});

test("허용 경로를 앞에 품은 다른 파일이 생기면 딴것으로 잡는다", () => {
  const 전 = [];
  const 후 = ["?? wiki/점검/_제안-2026-08-10.json.bak"];
  const r = strayChanges(전, 후, "2026-08-10");
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.딴것.length, 1);
  assert.match(r.딴것[0], /\.bak/);
});

test("원래 있던 변경은 딴것으로 안 잡는다", () => {
  const 전 = ["M raw/CLAUDE.md", " M raw/기타.md"];
  const 후 = ["M raw/CLAUDE.md", " M raw/기타.md"];
  const r = strayChanges(전, 후, "2026-08-10");
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.딴것, []);
});

test("상태 표시가 ?? 든  M 이든 경로를 제대로 뽑는다", () => {
  const 날짜 = "2026-08-10";
  // "??" (새 파일)과 " M"(수정, X가 공백) 둘 다 허용 경로 그 자체를 가리키면 통과해야 한다 —
  // 경로뽑기가 상태 표시 폭(2글자+공백)을 제대로 걷어내는지 보는 것이다.
  const r1 = strayChanges([], [`?? wiki/점검/_제안-${날짜}.json`], 날짜);
  assert.strictEqual(r1.ok, true, "?? 상태에서도 경로를 제대로 뽑아야 한다");
  const r2 = strayChanges([], [` M wiki/점검/_제안-${날짜}.json`], 날짜);
  assert.strictEqual(r2.ok, true, " M 상태에서도 경로를 제대로 뽑아야 한다");
  // 대조군: 허용 경로가 아닌 딴 파일은 어느 상태 표시든 딴것으로 잡혀야 한다
  const r3 = strayChanges([], [" M raw/딴파일.md"], 날짜);
  assert.strictEqual(r3.ok, false);
  assert.strictEqual(r3.딴것.length, 1);
});
