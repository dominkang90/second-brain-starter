// 위키 폴더를 읽어서 화면이 쓸 데이터로 바꾼다.
// 이 파일은 "위키 형식"만 안다. HTTP는 모른다 (server.js 담당).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

// index/log/decisions는 운영 파일이라 내용 페이지가 아니다 (wiki/CLAUDE.md 참고)
const OPERATIONAL = new Set(["index.md", "log.md", "decisions.md", "CLAUDE.md", "AGENTS.md"]);
const STALE_DAYS = 90;

function walk(dir) {
  let out = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out; // 폴더가 없으면 빈 목록 (위키에 raw/videos 등이 없을 수 있음)
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "archive" || e.name === ".obsidian" || e.name === "graphify-out") continue;
      out = out.concat(walk(full));
    } else if (e.name.endsWith(".md")) {
      out.push(full);
    }
  }
  return out;
}

// frontmatter는 우리가 쓰는 좁은 형태만 지원한다.
// key: value / key: [a, b] / key: ["[[x]]", "[[y]]" ] / key: (빈 값)
function parseFrontmatter(text) {
  if (!text.startsWith("---")) return { data: {}, body: text };
  const end = text.indexOf("\n---", 3);
  if (end === -1) return { data: {}, body: text };
  const head = text.slice(3, end);
  const body = text.slice(end + 4);
  const data = {};
  for (const line of head.split("\n")) {
    const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    let raw = m[2].trim();
    if (raw === "") {
      data[key] = null; // 빈 값 = 아직 없음 (verified가 대표적)
    } else if (raw.startsWith("[") && raw.endsWith("]")) {
      // 따옴표 안의 쉼표를 살린다 — 파일명에 쉼표가 든 경우가 실제로 있다
      // (예: "...만들기, 이것만 보세요— 클로드 코드 × 옵시디언 × Graphify")
      data[key] = [...raw.slice(1, -1).matchAll(/"([^"]*)"|'([^']*)'|([^,]+)/g)]
        .map((m) => (m[1] ?? m[2] ?? m[3]).trim())
        .filter(Boolean);
    } else {
      data[key] = raw.replace(/^["']|["']$/g, "");
    }
  }
  return { data, body };
}

function extractLinks(body) {
  const out = new Set();
  for (const m of body.matchAll(/\[\[([^\]]+)\]\]/g)) {
    out.add(m[1].split("|")[0].trim());
  }
  return [...out];
}

function daysSince(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d)) return null;
  return Math.floor((Date.now() - d.getTime()) / 86400000);
}

// [[...]] 안의 값은 "제목"일 수도 "raw/폴더/파일명" 경로일 수도 있다.
// 둘 다 마지막 조각(파일명)으로 맞춰본다.
function tail(link) {
  return link.split("/").pop().replace(/\.md$/, "");
}

export function scanVault(vaultPath) {
  const wikiDir = join(vaultPath, "wiki");
  const rawDir = join(vaultPath, "raw");

  // 1. 위키 내용 페이지
  const pages = walk(wikiDir)
    .filter((f) => !OPERATIONAL.has(f.split(sep).pop()))
    .map((file) => {
      const text = readFileSync(file, "utf8");
      const { data, body } = parseFrontmatter(text);
      const rel = relative(vaultPath, file).split(sep).join("/");
      const title = data.title || tail(file);
      return {
        title,
        file: rel,
        folder: rel.split("/")[1] || "",
        type: data.type || "",
        status: data.status || "",
        created: data.created || null,
        updated: data.updated || null,
        verified: data.verified || null,
        verifiedDaysAgo: daysSince(data.verified),
        sources: Array.isArray(data.sources) ? data.sources.map((s) => s.replace(/\[\[|\]\]/g, "")) : [],
        links: extractLinks(body),
        words: body.trim().split(/\s+/).length,
      };
    });

  // 2. 링크 관계 — 위키 페이지끼리 연결된 것만 (raw 링크는 그래프에서 뺀다)
  const byTitle = new Map(pages.map((p) => [p.title, p]));
  const inbound = new Map(pages.map((p) => [p.title, 0]));
  const edges = [];
  for (const p of pages) {
    for (const l of p.links) {
      const target = byTitle.has(l) ? l : null;
      if (!target || target === p.title) continue;
      edges.push({ from: p.title, to: target });
      inbound.set(target, inbound.get(target) + 1);
    }
  }
  for (const p of pages) p.inbound = inbound.get(p.title);

  // 3. 결정 기록
  const decisions = parseDecisions(join(wikiDir, "decisions.md"));

  // 4. 아직 위키로 안 넘어온 raw 자료
  //    (어느 위키 페이지의 sources에도 안 잡힌 raw 파일)
  const cited = new Set();
  for (const p of pages) for (const s of p.sources) cited.add(tail(s));
  const rawFiles = walk(rawDir)
    .map((f) => relative(vaultPath, f).split(sep).join("/"))
    .filter((f) => !f.includes("/workcat/") && !/\/(CLAUDE|AGENTS)\.md$/.test(f));
  const undigested = rawFiles.filter((f) => !cited.has(tail(f)));

  // 5. 건강 상태
  const health = {
    neverVerified: pages.filter((p) => !p.verified).map((p) => p.title),
    stale: pages
      .filter((p) => p.verifiedDaysAgo !== null && p.verifiedDaysAgo > STALE_DAYS)
      .map((p) => ({ title: p.title, days: p.verifiedDaysAgo })),
    orphans: pages.filter((p) => p.inbound === 0).map((p) => p.title),
    undigested,
    staleDays: STALE_DAYS,
  };

  return {
    vaultPath,
    scannedAt: new Date().toISOString(),
    pages,
    edges,
    decisions,
    health,
    counts: {
      pages: pages.length,
      edges: edges.length,
      decisions: decisions.length,
      rawFiles: rawFiles.length,
      undigested: undigested.length,
    },
  };
}

// decisions.md의 고정 형식을 읽는다.
//   ## [YYYY-MM-DD] 제목
//   - **정한 것**: ...
export function parseDecisions(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out = [];
  const blocks = text.split(/^## /m).slice(1);
  for (const b of blocks) {
    const head = b.split("\n")[0];
    const m = head.match(/^\[(\d{4}-\d{2}-\d{2})\]\s*(.+)$/);
    if (!m) continue;
    const field = (name) => {
      const fm = b.match(new RegExp(`\\*\\*${name}\\*\\*:\\s*(.+)`));
      return fm ? fm[1].trim() : "";
    };
    out.push({
      date: m[1],
      title: m[2].trim(),
      decided: field("정한 것"),
      why: field("왜"),
      alternative: field("대신 검토한 것"),
      related: field("관련"),
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
