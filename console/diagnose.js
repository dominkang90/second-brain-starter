// 위키를 읽어 "어디가 비었고 무엇이 안 이어졌는지"를 계산한다.
// 이 파일은 **아무것도 쓰지 않는다** — 그래서 언제 몇 번을 돌려도 안전하다.
// 파일을 쓰는 일은 loop.js가 맡는다.

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";

// 지식 페이지가 아닌 것들 (scan.js와 같은 기준 + 인계장)
const 운영파일 = new Set(["index.md", "log.md", "decisions.md", "CLAUDE.md", "AGENTS.md", "HANDOFF.md"]);
const 건너뛸폴더 = /^(archive|workcat|graphify-out|assets|\.git|\.obsidian|node_modules|점검|backups)$/;
const 지식폴더 = /[\\/](개념|요약|인사이트|콘텐츠아이디어)[\\/]/;
const 낡음기준일 = 30;

function 훑기(dir, out = []) {
  let 목록;
  try { 목록 = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of 목록) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!건너뛸폴더.test(e.name)) 훑기(p, out); }
    else if (e.name.endsWith(".md") && !운영파일.has(e.name)) out.push(p);
  }
  return out;
}

// 머릿말을 읽는다.
// 값이 여러 줄에 걸칠 수 있다(sources가 대표적) — 들여쓰기된 줄은 앞 키에 이어 붙인다.
// 이걸 안 하면 다음 키(verified) 값으로 딸려 들어가 없는 문제를 만들어낸다.
//
// 웹 클리퍼는 tags/author 같은 값을 YAML 리스트로 쓴다:
//   tags:
//     - "raw"
//     - "article"
// 이 경우 값 줄은 비어 있고, 딸린 줄이 전부 "- 항목" 꼴이다. 그냥 문자열로
// 이어 붙이면 `- "raw" - "article"`처럼 쓰레기가 된다 — 대신 인라인 배열
// 문자열 `[raw, article]`로 모아서, 기존에 문자열로 다루던 곳(fm.sources 등)이
// 그대로 돌아가게 한다.
export function parseFront(text) {
  const t = String(text).replace(/^﻿/, "");
  if (!t.startsWith("---")) return { fm: null, body: t };
  const 끝 = t.indexOf("\n---", 3);
  if (끝 === -1) return { fm: null, body: t };

  // 먼저 키별로 값 줄과 딸린(들여쓰기된) 줄들을 모은다.
  const 블록 = [];
  for (const 줄 of t.slice(4, 끝).split(/\r?\n/)) {
    const m = 줄.match(/^([A-Za-z가-힣_]+):\s?(.*)$/);
    if (m) 블록.push({ 키: m[1], 값: m[2].trim(), 딸린줄들: [] });
    else if (블록.length && /^\s+\S/.test(줄)) 블록[블록.length - 1].딸린줄들.push(줄);
  }

  const fm = {};
  for (const { 키, 값, 딸린줄들 } of 블록) {
    const 리스트항목 = 딸린줄들.filter((줄) => /^\s*-\s+\S/.test(줄));
    if (!값 && 딸린줄들.length && 리스트항목.length === 딸린줄들.length) {
      const 항목들 = 리스트항목.map((줄) => 줄.trim().replace(/^-\s+/, "").replace(/^["']|["']$/g, ""));
      fm[키] = `[${항목들.join(", ")}]`;
    } else {
      fm[키] = [값, ...딸린줄들.map((줄) => 줄.trim())].join(" ").trim();
    }
  }
  return { fm, body: t.slice(끝 + 4) };
}

export const 태그목록 = (값) =>
  String(값 || "").replace(/^\[|\]$/g, "").split(",")
    .map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);

const 정규화 = (s) => s.toLowerCase().replace(/[-_\s]/g, "");

// 현지(로컬) 날짜를 YYYY-MM-DD로 낸다.
// toISOString()은 UTC 기준이라, 한국 새벽 0~9시엔 날짜가 하루 밀린다.
// getFullYear/getMonth/getDate는 실행 환경의 현지 시간을 쓰므로 그 문제가 없다.
// server.js도 이 함수를 그대로 써야 한다 — 두 곳이 각자 계산하면 반드시 어긋난다.
export function localDate(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function diagnose(vaultPath) {
  const 위키 = 훑기(join(vaultPath, "wiki")).filter((p) => 지식폴더.test(p));
  const 원본 = 훑기(join(vaultPath, "raw"));
  const 전체 = [...위키, ...원본];

  const 읽음 = new Map(전체.map((p) => [p, parseFront(readFileSync(p, "utf8"))]));
  const 제목 = new Set(위키.map((p) => basename(p, ".md")));

  // ── 끊긴 링크 · 고아 페이지
  const 들어옴 = new Map([...제목].map((t) => [t, 0]));
  const 끊긴링크 = [];
  for (const p of 위키) {
    for (const m of 읽음.get(p).body.matchAll(/\[\[([^\]|#]+)/g)) {
      const 대상 = m[1].trim();
      if (제목.has(대상)) 들어옴.set(대상, 들어옴.get(대상) + 1);
      else if (!대상.startsWith("raw/")) 끊긴링크.push(`${basename(p, ".md")} → [[${대상}]]`);
    }
  }
  const 고아페이지 = [...들어옴].filter(([, n]) => n === 0).map(([t]) => t);

  // ── 목차 누락
  const 목차파일 = join(vaultPath, "wiki", "index.md");
  const 목차 = existsSync(목차파일) ? readFileSync(목차파일, "utf8") : "";
  const 목차누락 = [...제목].filter((t) => !목차.includes(`[[${t}]]`));

  // ── 빈 섹션 (제목 다음이 바로 다른 제목이거나 파일 끝)
  const 빈섹션 = [];
  for (const p of 위키) {
    const 줄들 = 읽음.get(p).body.split(/\r?\n/);
    for (let i = 0; i < 줄들.length; i++) {
      if (!/^#{2,}\s/.test(줄들[i])) continue;
      let j = i + 1;
      while (j < 줄들.length && !줄들[j].trim()) j++;
      if (j >= 줄들.length || /^#{2,}\s/.test(줄들[j])) 빈섹션.push(`${basename(p, ".md")} :: ${줄들[i].trim()}`);
    }
  }

  // ── 출처 · 검증 · 낡음 (위키 페이지에만 적용)
  const 오늘 = new Date();
  const 출처없음 = [], 검증없음 = [], 낡은페이지 = [];
  for (const p of 위키) {
    const fm = 읽음.get(p).fm || {};
    const 이름 = basename(p, ".md");
    if (!fm.sources || fm.sources === "[]") 출처없음.push(이름);
    if (!fm.verified) 검증없음.push(이름);
    const d = fm.updated && new Date(fm.updated);
    if (d && !isNaN(d)) {
      const 일 = Math.round((오늘 - d) / 86400000);
      if (일 >= 낡음기준일) 낡은페이지.push(`${이름} (${일}일)`);
    }
  }

  // ── 태그
  const 집계 = new Map();
  const 태그없는파일 = [], 머릿말없음 = [];
  for (const p of 전체) {
    const { fm } = 읽음.get(p);
    if (!fm) { 머릿말없음.push(basename(p, ".md")); continue; }
    const ts = 태그목록(fm.tags);
    if (!ts.length) 태그없는파일.push(basename(p, ".md"));
    for (const t of ts) 집계.set(t, (집계.get(t) || 0) + 1);
  }
  const 이름들 = [...집계.keys()];
  const 합칠태그 = [];
  for (let i = 0; i < 이름들.length; i++)
    for (let j = i + 1; j < 이름들.length; j++) {
      const [a, b] = [정규화(이름들[i]), 정규화(이름들[j])];
      if (a === b || (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))))
        합칠태그.push(`${이름들[i]}(${집계.get(이름들[i])}) ↔ ${이름들[j]}(${집계.get(이름들[j])})`);
    }
  const 외톨이태그 = [...집계].filter(([, n]) => n === 1).map(([t]) => t);

  // ── 참고: 위키 어디에도 이름이 안 나오는 raw
  const 언급 = 위키.map((p) => 읽음.get(p).body + (읽음.get(p).fm?.sources || "")).join("\n");
  const 안쓰인raw = 원본.filter((p) => !언급.includes(basename(p, ".md"))).map((p) => basename(p, ".md"));

  const 상세 = { 끊긴링크, 고아페이지, 목차누락, 빈섹션, 출처없음, 낡은페이지,
                 태그없는파일, 머릿말없음, 합칠태그, 외톨이태그, 검증없음, 안쓰인raw };
  const 수치 = {};
  for (const [k, v] of Object.entries(상세)) 수치[k] = v.length;

  return {
    기준: { 위키: 위키.length, raw: 원본.length, 날짜: localDate(오늘) },
    수치, 상세,
  };
}
