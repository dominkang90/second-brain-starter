// 진단 결과를 파일로 남기고, 지난번과 견준다.
// 계산은 diagnose.js가 하고, 이 파일은 **쓰는 일**을 맡는다.
// 머릿말에 숫자를 넣는 게 핵심이다 — 그래야 지난 보고서와 비교해서
// "빈칸이 5개에서 2개로 줄었다"를 볼 수 있고, 그게 있어야 루프가 된다.

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { execFile } from "node:child_process";

import { parseFront } from "./diagnose.js";
import { backupFile } from "./edit.js";

const 점검폴더 = (vaultPath) => join(vaultPath, "wiki", "점검");

export function lastReports(vaultPath, n = 2) {
  const dir = 점검폴더(vaultPath);
  let 파일들;
  try { 파일들 = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f)); } catch { return []; }
  return 파일들.sort().reverse().slice(0, n).map((f) => {
    const { fm } = parseFront(readFileSync(join(dir, f), "utf8"));
    const 수치 = {};
    for (const [k, v] of Object.entries(fm || {})) {
      if (["title", "type", "created"].includes(k)) continue;
      const num = Number(v);
      if (Number.isFinite(num)) 수치[k] = num;
    }
    return { 날짜: f.replace(/\.md$/, ""), 수치 };
  });
}

export function saveReport(vaultPath, 결과) {
  const dir = 점검폴더(vaultPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const 날짜 = 결과.기준.날짜;

  // 비교 대상은 "오늘 것을 뺀" 가장 최근 보고서다.
  // 같은 날 두 번 돌렸을 때 자기 자신과 비교하면 늘 0이 나온다.
  const 지난것 = lastReports(vaultPath, 5).find((r) => r.날짜 !== 날짜);
  const 비교 = {};
  if (지난것) {
    for (const [k, 후] of Object.entries(결과.수치)) {
      if (!(k in 지난것.수치)) continue;
      const 전 = 지난것.수치[k];
      비교[k] = { 전, 후, 증감: 후 - 전 };
    }
  }

  const 머릿말 = [
    "---",
    `title: 위키 점검 ${날짜}`,
    "type: 점검",
    `created: ${날짜}`,
    `위키페이지: ${결과.기준.위키}`,
    `raw파일: ${결과.기준.raw}`,
    ...Object.entries(결과.수치).map(([k, v]) => `${k}: ${v}`),
    "---",
  ].join("\n");

  const 본문 = Object.entries(결과.상세 || {})
    .filter(([, 목록]) => 목록 && 목록.length)
    .map(([k, 목록]) => `## ${k} ${목록.length}건\n` + 목록.map((x) => `- ${x}`).join("\n"))
    .join("\n\n");

  const file = join(dir, `${날짜}.md`);
  writeFileSync(file, `${머릿말}\n\n${본문 || "문제를 찾지 못했습니다."}\n`, "utf8");
  return { ok: true, file, 비교 };
}

// ── 태그 ──────────────────────────────────────────────────────────
// AI가 제안한 태그를 미리 보여주고, 승인받으면 한 번에 적용한다.
// **머릿말의 tags: 줄만** 바꾼다. 본문을 건드리면 미리보기가 읽을 수 없게 된다.

export function readProposal(vaultPath, 날짜) {
  const file = join(점검폴더(vaultPath), `_제안-${날짜}.json`);
  if (!existsSync(file)) return { ok: false, error: `제안 파일이 없습니다: ${file}` };
  try {
    const j = JSON.parse(readFileSync(file, "utf8"));
    return { ok: true, 태그: j.태그 || [], 후보: j.후보 || [] };
  } catch (err) {
    return { ok: false, error: `제안 파일을 읽지 못했습니다: ${err.message}` };
  }
}

// 볼트 밖으로 나가는 경로를 막는다 — 제안 파일은 AI가 쓴 것이라 그대로 믿지 않는다
function 볼트안경로(vaultPath, 상대) {
  if (!상대) return null;   // 빈 값이면 resolve가 볼트 뿌리 자체를 돌려준다 — 그걸 파일로 읽으면 EISDIR로 죽는다
  const 뿌리 = resolve(vaultPath);
  const 절대 = resolve(뿌리, String(상대));
  return 절대 === 뿌리 || 절대.startsWith(뿌리 + sep) ? 절대 : null;
}

const 태그줄 = (tags) => `tags: [${tags.join(", ")}]`;

function 태그바꾼글(원문, tags) {
  const t = String(원문).replace(/^﻿/, "");
  if (!t.startsWith("---")) return null;                 // 머릿말이 없으면 건드리지 않는다
  const 끝 = t.indexOf("\n---", 3);
  if (끝 === -1) return null;
  const 머릿말 = t.slice(4, 끝).split(/\r?\n/);
  const 자리 = 머릿말.findIndex((줄) => /^tags:/.test(줄));
  if (자리 === -1) { 머릿말.push(태그줄(tags)); }        // 없으면 맨 끝에 새로 넣는다
  else {
    // tags:가 YAML 리스트("  - 항목")로 쓰였으면 딸린 줄까지 통째로 갈아끼운다.
    // 안 그러면 새 tags: 줄 밑에 옛 "- 항목" 줄들이 찌꺼기로 남아 머릿말이 깨진다.
    // 들여쓰기 없는 다음 키가 나오는 지점까지가 tags:의 값이다.
    let 끝자리 = 자리 + 1;
    while (끝자리 < 머릿말.length && /^\s+-\s/.test(머릿말[끝자리])) 끝자리++;
    머릿말.splice(자리, 끝자리 - 자리, 태그줄(tags));
  }
  return `---\n${머릿말.join("\n")}\n${t.slice(끝 + 1)}`;
}

export function planTags(vaultPath, 제안) {
  const 태그들 = (제안 && 제안.태그) || [];

  // 같은 path가 두 번 오면 applyTags의 find()가 첫 항목만 잡아 뒤엣것을 조용히
  // 무시하게 된다. 조용히 무시하는 대신 여기서 걸러서 알린다.
  const 중복 = [...new Set(태그들.map((x) => x.path).filter((p, i, arr) => arr.indexOf(p) !== i))];
  if (중복.length) return { ok: false, error: `같은 파일이 제안에 여러 번 나왔습니다: ${중복.join(", ")}` };

  const 항목 = [];
  for (const x of 태그들) {
    const 절대 = 볼트안경로(vaultPath, x.path);
    if (!절대) return { ok: false, error: `볼트 안 경로가 아닙니다: ${x.path}` };
    if (!existsSync(절대)) { 항목.push({ path: x.path, 건너뜀: "파일이 없습니다" }); continue; }
    const 원문 = readFileSync(절대, "utf8");
    const { fm } = parseFront(원문);
    if (!fm) { 항목.push({ path: x.path, 건너뜀: "머릿말이 없어 손대지 않습니다" }); continue; }
    const 전 = fm.tags || "(없음)";
    const 후 = `[${(x.tags || []).join(", ")}]`;
    if (전 === 후) { 항목.push({ path: x.path, 건너뜀: "이미 같습니다" }); continue; }
    항목.push({ path: x.path, 전, 후, 왜: x.왜 || "" });
  }
  return {
    ok: true, 항목,
    바뀔것: 항목.filter((x) => !x.건너뜀).length,
    건너뛴것: 항목.filter((x) => x.건너뜀).length,
  };
}

export function applyTags(vaultPath, 제안) {
  const 계획 = planTags(vaultPath, 제안);
  if (!계획.ok) return 계획;
  const 백업 = [];
  let 적용 = 0;
  for (const x of 계획.항목) {
    if (x.건너뜀) continue;
    const 절대 = 볼트안경로(vaultPath, x.path);
    const 새글 = 태그바꾼글(readFileSync(절대, "utf8"), 제안.태그.find((t) => t.path === x.path).tags || []);
    if (!새글) continue;
    백업.push(backupFile(절대));
    writeFileSync(절대, 새글, "utf8");
    적용++;
  }
  return { ok: true, 적용, 건너뜀: 계획.건너뛴것, 백업 };
}

// ── AI 호출 ───────────────────────────────────────────────────────
// 클로드를 부르는 일은 run.js가 이미 한다. 여기서는 **무엇을 시킬지**만 만든다.

export function loopPrompt(vaultPath, 결과, 날짜) {
  const 외톨이 = (결과.상세.외톨이태그 || []).slice(0, 30).join(", ");
  const 태그없음 = (결과.상세.태그없는파일 || []).slice(0, 40).join(", ");
  const 합칠것 = (결과.상세.합칠태그 || []).join(" / ");
  const 낼곳 = `wiki/점검/_제안-${날짜}.json`;

  return [
    `볼트 ${vaultPath} 를 대상으로 태그를 채우고 콘텐츠 소재를 뽑아 주세요.`,
    ``,
    `## 지금 상태`,
    `- 태그가 없는 파일: ${태그없음 || "없음"}`,
    `- 한 번만 쓰인 태그(연결을 못 함): ${외톨이 || "없음"}`,
    `- 합칠 만한 태그: ${합칠것 || "없음"}`,
    ``,
    `## 할 일`,
    `1. 위 파일들을 열어 읽고, 각 파일에 맞는 태그를 정하세요.`,
    `   - **이미 쓰이는 태그를 우선 씁니다.** 새 태그를 만드는 건 정말 맞는 게 없을 때만.`,
    `   - 한 번만 쓰이는 태그가 줄어드는 방향으로 정하세요. 태그는 이어 주라고 있는 것입니다.`,
    `   - 합칠 만한 태그 쌍이 있으면 한쪽으로 몰아 주세요.`,
    `2. 태그로 묶인 덩어리를 보고 콘텐츠 소재 후보를 정확히 3개 내세요.`,
    `   - 자료가 여럿 모였는데 아직 결과물이 없는 쪽을 우선합니다.`,
    ``,
    `## 결과를 낼 곳`,
    `${낼곳} 한 파일에만 쓰세요. 형식은 정확히 이렇습니다:`,
    ``,
    `{"태그":[{"path":"raw/articles/예시.md","tags":["가","나"],"왜":"한 줄 이유"}],`,
    ` "후보":[{"제목":"...","묶인것":["[태그] 자료명"],"왜지금":"..."}]}`,
    ``,
    `- path는 볼트 기준 상대경로입니다.`,
    `- tags는 **그 파일의 최종 태그 전체**입니다. 더할 것만 적지 마세요.`,
    ``,
    `## 하면 안 되는 것`,
    `- 위 파일 말고 **다른 어떤 파일도 고치거나 만들지 마세요.** 태그는 사람이 확인한 뒤 관제소가 적용합니다.`,
    `- git 커밋을 하지 마세요.`,
  ].join("\n");
}

// 볼트의 git 상태를 **전부** 가져온다.
// run.js의 gitStatus()는 화면 표시용이라 앞 8줄(sample)만 준다 — 딴짓 감시엔 모자란다.
// core.quotePath=false를 강제한다 — 이게 꺼져 있으면(기본값) 한글 경로가
// 큰따옴표+8진수 이스케이프로 나와서 경로 비교가 깨진다.
// (줄 앞뒤를 trim하지 않는다 — porcelain 한 줄은 "상태 2글자 + 공백 1개 + 경로"
//  고정폭이라, trim으로 앞 공백을 지우면 그 폭이 무너져 경로뽑기가 틀어진다.)
export function vaultStatus(vaultPath) {
  return new Promise((ok) => {
    execFile("git", ["-c", "core.quotePath=false", "-C", vaultPath, "status", "--porcelain"],
      { windowsHide: true }, (err, stdout) => {
        if (err) return ok({ ok: false, error: "git 상태를 못 읽었습니다", 줄: [] });
        ok({ ok: true, 줄: String(stdout).split(/\r?\n/).filter((s) => s.length > 0) });
      });
  });
}

// git status --porcelain 한 줄에서 **경로만** 뽑는다.
// 형식은 "XY 경로" 또는 "XY 옛이름 -> 새이름" (XY=상태 2글자, 그 다음 공백 하나).
// 이름이 바뀐 줄은 새 이름을 기준으로 본다. 방어적으로 큰따옴표도 벗긴다
// (quotePath=false를 강제해 두었지만, 혹시 몰라 겹으로 막는다).
function 경로뽑기(줄) {
  let s = String(줄 ?? "");
  s = s.length > 3 && s[2] === " " ? s.slice(3) : s.replace(/^\S+\s*/, "");
  const 화살 = s.indexOf(" -> ");
  if (화살 !== -1) s = s.slice(화살 + 4);
  s = s.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1);
  return s.replace(/\\/g, "/");
}

// AI가 제안 파일 말고 딴 걸 건드렸는지 본다.
// 프롬프트로 "쓰지 마라"라고만 하는 건 말로 막는 것이라, git으로 실제를 확인한다.
// **경로를 정확히 뽑아 정확히 같은지** 본다 — 부분 포함(includes)으로 하면
// "...json.bak"처럼 허용 경로를 앞에 품은 딴 파일도 조용히 통과해 버린다.
export function strayChanges(전줄, 후줄, 날짜) {
  const 허용 = `wiki/점검/_제안-${날짜}.json`;
  const 전 = new Set(전줄 || []);
  const 딴것 = (후줄 || [])
    .filter((줄) => !전.has(줄))
    .filter((줄) => 경로뽑기(줄) !== 허용);
  return { ok: 딴것.length === 0, 딴것 };
}
