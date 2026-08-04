// 위키가 "어떻게 굴러가는지"를 설정 파일에서 뽑아낸다.
// scan.js가 지식 '내용'을 읽는다면, 여기는 '절차'를 읽는다.
//
// 핵심 원칙: 파이프라인 그림을 여기에 적어두지 않는다.
// 실제 설정 파일(창구 스킬·settings.json·계층 규칙)에서 읽어내야
// 사용자가 시스템을 바꿀 때 화면도 같이 바뀐다.

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { disabledHooks } from "./edit.js";
import { listMcp } from "./mcp.js";

const exists = (p) => { try { return existsSync(p); } catch { return false; } };
const read = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const lineCount = (t) => (t ? t.split("\n").length : 0);

// ── 1. 3계층 (raw → wiki → Output) ────────────────────────────────
// 폴더 안의 .md를 센다 (archive 등 잡음은 뺀다)
function countMd(dir, skip = /(^|[\\/])(archive|workcat|graphify-out|\.obsidian)([\\/]|$)/) {
  let n = 0;
  const walk = (d, rel = "") => {
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (skip.test(r)) continue;
      if (e.isDirectory()) walk(join(d, e.name), r);
      else if (e.name.endsWith(".md")) n++;
    }
  };
  walk(dir);
  return n;
}

// Output은 "결과물 묶음" 단위가 자연스럽다 (인스타그램/미국주식-롤러코스터 같은 폴더)
function countOutputs(dir) {
  let n = 0;
  try {
    for (const top of readdirSync(dir, { withFileTypes: true })) {
      if (!top.isDirectory() || top.name.startsWith("_") || top.name.startsWith(".")) continue;
      try {
        n += readdirSync(join(dir, top.name), { withFileTypes: true }).filter((e) => e.isDirectory()).length;
      } catch {}
    }
  } catch {}
  return n;
}

function readLayers(vault) {
  // title = 사람이 읽는 이름, key = 실제 폴더 이름(자세히 볼 때만 보여준다)
  const defs = [
    { key: "raw", title: "모아둔 원본", role: "손대지 않는 자료", detail: "자료를 그냥 던져두는 곳. AI는 읽기만 하고 고치지 않는다", unit: "개" },
    { key: "wiki", title: "정리된 지식", role: "AI가 써서 쌓는 곳", detail: "읽고 소화한 결과가 쌓인다. 사람은 읽고 AI가 쓴다", unit: "글" },
    { key: "Output", title: "만든 결과물", role: "바깥으로 내보낼 것", detail: "위키를 재료로 만든 카드뉴스·영상·글", unit: "개" },
  ];
  return defs.map((d) => {
    const dir = join(vault, d.key);
    const count = d.key === "Output" ? countOutputs(dir) : countMd(dir);
    const rules = ["CLAUDE.md", "AGENTS.md"]
      .map((f) => ({ file: `${d.key}/${f}`, exists: exists(join(dir, f)), lines: lineCount(read(join(dir, f))) }))
      .filter((r) => r.exists);
    let subfolders = [];
    try {
      subfolders = readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .map((e) => e.name);
    } catch {}
    return { ...d, present: exists(dir), count, rules, subfolders, folder: d.key };
  });
}

// ── 2. 창구(라우터)의 갈래 표 ─────────────────────────────────────
// ~/.claude/skills/wiki/SKILL.md 안의 마크다운 표를 그대로 읽는다.
// 사용자가 그 표를 고치면 화면도 따라 바뀐다.
function readRoutes(skillFile, vault) {
  const text = read(skillFile);
  if (!text) return { found: false, routes: [] };

  const rows = [];
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    const cells = line.split("|").map((c) => c.trim()).filter((c, i, a) => !(i === 0 && !c) && !(i === a.length - 1 && !c));
    if (cells.length < 3) continue;
    if (/^-+$/.test(cells[0].replace(/[:\s-]/g, "-"))) continue;   // |---|---| 구분선
    if (cells[0].includes("사용자가") || cells[1] === "한다") continue; // 머리글
    rows.push(cells);
  }

  const routes = rows.map((c) => {
    // 세 번째 칸에 적힌 절차 파일들이 실제로 있는지 확인한다
    const targets = [...c[2].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    return {
      trigger: c[0].replace(/\*\*/g, ""),
      action: c[1].replace(/\*\*/g, ""),
      sources: targets.map((t) => {
        const rel = t.replace(/\\/g, "/");
        return { path: rel, exists: exists(join(vault, rel)) };
      }),
    };
  });
  return { found: true, file: skillFile, routes };
}

// ── 3. 자동으로 도는 것 (훅) ──────────────────────────────────────
function readHooks(settingsFile) {
  const text = read(settingsFile);
  if (!text) return { found: false, hooks: [] };
  let json;
  try { json = JSON.parse(text); } catch { return { found: false, hooks: [], error: "settings.json을 읽지 못했습니다" }; }

  // edit.js와 같은 방식으로 id를 만든다 — 화면에서 껐다 켤 때 이 id로 가리킨다
  const hookId = (event, matcher, command) =>
    createHash("sha1").update(`${event}|${matcher || ""}|${command}`, "utf8").digest("hex").slice(0, 12);

  const out = [];
  for (const [event, groups] of Object.entries(json.hooks || {})) {
    for (const g of groups || []) {
      for (const h of g.hooks || []) {
        const cmd = String(h.command || "");
        // 훅이 화면에 뿌리는 메시지를 라벨로 쓴다.
        // 대괄호 안이 글자로 시작해야 한다 — 안 그러면 셸의 `[ $((a-b)) -gt 1 ]` 같은 걸 집는다.
        const msg = cmd.match(/\[([가-힣A-Za-z][^\]\\]{1,38})\]([^'"\\]{0,60})/);
        const label = msg ? (msg[1] + (msg[2] || "")).trim() : cmd.slice(0, 50) + "…";
        // grep -E '...' 안의 키워드에서 무엇에 반응하는지 뽑는다
        const kw = cmd.match(/grep -qiE ['"]\(?([^'"]{5,90})/)?.[1];
        out.push({
          id: hookId(event, g.matcher, cmd),
          event,
          matcher: g.matcher || "(전부)",
          label,
          triggers: kw ? kw.split("|").slice(0, 6).map((s) => s.replace(/[()\\]/g, "")) : [],
          timeout: h.timeout || null,
          enabled: true,
        });
      }
    }
  }

  // 꺼둔 훅도 함께 보여준다 — 화면에 안 나오면 다시 켤 방법이 없다
  for (const d of disabledHooks()) {
    const cmd = String(d.hook?.command || "");
    const kw = cmd.match(/grep -qiE ['"]\(?([^'"]{5,90})/)?.[1];
    out.push({
      id: d.id,
      event: d.event,
      matcher: d.matcher || "(전부)",
      label: d.label,
      triggers: kw ? kw.split("|").slice(0, 6).map((s) => s.replace(/[()\\]/g, "")) : [],
      timeout: d.hook?.timeout || null,
      enabled: false,
    });
  }
  return { found: true, file: settingsFile, hooks: out, model: json.model || null, plugins: Object.keys(json.enabledPlugins || {}) };
}

// ── 4. 볼트 안의 절차 스킬 ────────────────────────────────────────
function readSkills(vault) {
  const dir = join(vault, ".claude", "skills");
  let names = [];
  try { names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch {}
  return names.map((name) => {
    const text = read(join(dir, name, "SKILL.md")) || "";
    const desc = text.match(/^description:\s*(.+)$/m)?.[1] || "";
    return { name, desc: desc.length > 110 ? desc.slice(0, 110) + "…" : desc, lines: lineCount(text) };
  });
}

// ── 5. 멈추고 확인받는 지점 (승인 게이트) ─────────────────────────
// 규칙 파일에서 "하드 스톱"·"승인"·"확인받" 같은 표시가 붙은 줄을 찾는다.
function readGates(vault) {
  const files = ["CLAUDE.md", "raw/CLAUDE.md", "wiki/CLAUDE.md", "Output/CLAUDE.md"];
  const out = [];
  for (const f of files) {
    const text = read(join(vault, f));
    if (!text) continue;
    for (const line of text.split("\n")) {
      if (!/하드 스톱|승인|확인받|허락받/.test(line)) continue;
      const clean = line.replace(/^[\s\d.>*-]+/, "").replace(/\*\*/g, "").trim();
      if (clean.length < 10) continue;
      out.push({ file: f, text: clean.length > 160 ? clean.slice(0, 160) + "…" : clean });
    }
  }
  return out;
}

// ── 6. 위 재료로 노드 그래프를 만든다 ────────────────────────────
// 노드 배치를 손으로 적지 않는다. 위에서 읽어낸 사실로만 만든다 —
// 갈래가 늘면 노드도 늘고, 절차 파일이 사라지면 그 노드가 빨갛게 뜬다.
function buildGraph({ layers, router, hooks, gates, skills, mcp, agents }, vault, claudeHome) {
  const nodes = [];
  const edges = [];
  const add = (n) => { nodes.push(n); return n.id; };
  const link = (from, to, kind = "flow") => edges.push({ from, to, kind });

  const layerOf = (p) => ["raw", "wiki", "Output"].find((k) => p.startsWith(k + "/"));
  const L = Object.fromEntries(layers.map((l) => [l.key, l]));
  const ALL = router.routes.map((_, i) => `route${i}`);   // 모든 업무에 공통으로 보이는 노드

  // col 0 — 시작점
  add({ id: "raw", col: 0, row: 1, kind: "layer", icon: "📥", label: L.raw?.title || "모아둔 원본",
        sub: `${L.raw?.count ?? 0}개 · 손대지 않는 자료`, files: L.raw?.rules ?? [], tech: "raw 폴더",
        path: join(vault, "raw"), pathKind: "dir", of: ALL });
  add({ id: "me", col: 0, row: 0, kind: "input", icon: "🗣", label: '"위키 ..." 라고 부르기',
        sub: "어느 폴더에서 열든 여기로", of: ALL });

  // col 1 — 창구
  add({ id: "router", col: 1, row: 0.5, kind: "router", icon: "🗂", label: "위키 창구",
        sub: router.found ? `내 말을 ${router.routes.length}갈래로 나눔` : "못 찾음",
        tech: "~/.claude/skills/wiki/SKILL.md",
        path: join(claudeHome, "skills", "wiki", "SKILL.md"), pathKind: "file", of: ALL });
  link("me", "router");
  link("raw", "router");

  // col 2~4 — 갈래마다: 갈래 노드 → 절차 파일 노드 → (해당 계층)
  const ICON = { 정리: "✍️", 묻기: "🔎", 만들기: "🎬", 점검: "🧹" };
  const layerNode = new Map();
  router.routes.forEach((r, i) => {
    const rid = `route${i}`;
    add({ id: rid, col: 2, row: i, kind: "route", icon: ICON[r.action] || "▶", label: r.action,
          sub: r.trigger.replace(/^"|"$/g, ""), of: [rid] });
    link("router", rid);

    r.sources.forEach((s, j) => {
      const sid = `${rid}_f${j}`;
      const tech = s.path.split("/").slice(-2).join("/");
      // 파일 이름 대신 "무슨 문서인지"를 보여준다. 실제 경로는 자세히 볼 때만.
      const name = /SKILL\.md$/i.test(s.path) ? `${r.action} 방법서`
                 : /AGENTS\.md$/i.test(s.path) ? `${L[layerOf(s.path)]?.title || layerOf(s.path)} 규칙(공용)`
                 : /CLAUDE\.md$/i.test(s.path) ? `${L[layerOf(s.path)]?.title || layerOf(s.path)} 규칙`
                 : tech;
      add({ id: sid, col: 3, row: i + j * 0.55, kind: "proc", icon: s.exists ? "📄" : "⚠️",
            label: name, sub: s.exists ? "이대로 따라 한다" : "파일이 없다", missing: !s.exists, tech,
            path: join(vault, s.path), pathKind: "file", of: [rid] });
      link(rid, sid);

      const lk = layerOf(s.path);
      if (lk && lk !== "raw") {
        if (!layerNode.has(lk)) {
          const l = L[lk];
          const n = { id: `layer_${lk}`, col: 4, row: i, kind: "layer", icon: lk === "wiki" ? "📚" : "📤",
                      label: l?.title || lk, sub: `${l?.count ?? 0}${l?.unit ?? ""} · ${l?.role ?? ""}`,
                      tech: `${lk} 폴더`,
                      files: l?.rules ?? [], path: join(vault, lk), pathKind: "dir", of: [] };
          add(n); layerNode.set(lk, n);
        }
        const ln = layerNode.get(lk);
        if (!ln.of.includes(rid)) ln.of.push(rid);   // 여러 업무가 같은 계층에 닿을 수 있다
        link(sid, `layer_${lk}`);
      }
    });

    // 이 갈래에 걸린 승인 게이트 (절차 파일이 있는 규칙 파일 기준)
    const mine = gates.filter((g) => r.sources.some((s) => s.path.endsWith(g.file)));
    if (mine.length) {
      const gid = `${rid}_gate`;
      add({ id: gid, col: 3, row: i - 0.55, kind: "gate", icon: "🛑",
            label: `멈춤 ${mine.length}곳`, sub: mine[0].text.slice(0, 46) + "…", gates: mine,
            path: join(vault, mine[0].file), pathKind: "file", of: [rid] });
      link(rid, gid, "attach");
    }
  });

  // 아래 레인 — 내가 안 시켜도 항상 도는 것 (업무와 무관하게 늘 돈다)
  // 꺼둔 훅은 회색으로 함께 보여준다. 안 보이면 다시 켤 수 없다.
  // 이벤트 이름이 영어라 "언제 걸리는지"를 우리말로 바꿔 보여준다.
  const WHEN = {
    PreToolUse: "파일을 고치기 직전",
    PostToolUse: "파일을 고친 직후",
    UserPromptSubmit: "내가 말을 걸 때마다",
    SessionStart: "대화를 새로 시작할 때",
    Stop: "대답을 마칠 때",
    Notification: "알림이 올 때",
  };
  // 훅 문구에 박힌 기술 이름(andrej-karpathy-skills:karpathy-guidelines 같은 것)은 빼고 보여준다.
  // 원문은 상자에 손을 올리거나 눌러서 볼 수 있다.
  const plain = (s) => String(s)
    .replace(/^자동 알림\s*/, "")
    .replace(/[A-Za-z][A-Za-z0-9_.]*[:-][A-Za-z0-9_.:-]+/g, "")   // foo-bar, a:b 형태
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([은는이가을를의])/g, "$1")
    .trim();

  hooks.hooks.forEach((h, i) => {
    const when = WHEN[h.event] || h.event;
    add({ id: `hook${i}`, hookId: h.id, col: i, row: 99,
          kind: h.enabled === false ? "hookoff" : "hook",
          icon: h.enabled === false ? "🔌" : "⚡",
          label: plain(h.label).slice(0, 34),
          full: h.label,
          sub: h.enabled === false ? `꺼둠 · ${when}` : when,
          tech: `${h.event}${h.matcher && h.matcher !== "(전부)" ? " · " + h.matcher : ""}`,
          triggers: h.triggers, hookEnabled: h.enabled !== false,
          path: join(claudeHome, "settings.json"), pathKind: "file", of: ALL, always: true });
  });

  // 위층 — 누가 이 위키를 쓰나. 평소엔 위키에 집중하도록 흐리게, 전체를 볼 땐 진하게.
  if (agents) {
    const A = agents;
    add({ id: "person", col: 0, row: -3, kind: "person", icon: "🧑", label: "나",
          sub: "여기서 시작한다", upper: true, of: ALL, always: true });
    add({ id: "app_claude", col: 1, row: -3.7, kind: "app", icon: "🤖", label: "클로드 코드",
          sub: `쓸 수 있는 기술 ${A.claude.skills}개`, tech: A.claude.path,
          path: A.claude.path, pathKind: "dir", upper: true, of: ALL, always: true });
    if (A.codex.present) {
      add({ id: "app_codex", col: 1, row: -2.3, kind: "app", icon: "🧩", label: "코덱스",
            sub: `같은 기술 ${A.codex.skills}개를 같이 씀`, tech: A.codex.config,
            path: A.codex.path, pathKind: "dir", upper: true, of: ALL, always: true });
    }
    add({ id: "shared_rules", col: 2, row: -3.7, kind: "shared", icon: "📜", label: "둘이 같이 보는 규칙",
          sub: A.sharedRules.exists ? `${A.sharedRules.lines}줄` : "없음",
          tech: A.sharedRules.path, path: A.sharedRules.path, pathKind: "file",
          upper: true, of: ALL, always: true });
    add({ id: "handoff", col: 2, row: -2.3, kind: "shared", icon: "🔄", label: "하던 일 인계장",
          sub: A.handoff.exists ? `${A.handoff.lines}줄 · 이어서 하기` : "없음",
          tech: A.handoff.path, path: A.handoff.path, pathKind: "file",
          upper: true, of: ALL, always: true });

    link("person", "app_claude", "upper");
    if (A.codex.present) link("person", "app_codex", "upper");
    link("app_claude", "shared_rules", "upper");
    if (A.codex.present) link("app_codex", "shared_rules", "upper");
    link("app_claude", "handoff", "upper");
    if (A.codex.present) link("app_codex", "handoff", "upper");
    link("shared_rules", "router", "upper");
    link("handoff", "router", "upper");
  }

  // MCP 레인 — 클로드가 바깥 도구와 연결되는 통로. 업무와 무관하게 늘 붙어 있다.
  const HEALTH = { "Connected": "쓸 수 있음", "Failed": "연결 안 됨", "Needs authentication": "로그인 필요" };
  (mcp?.servers || []).forEach((s, i) => {
    const h = Object.entries(HEALTH).find(([k]) => (s.health || "").includes(k))?.[1]
              || (s.health || "").replace(/[√✔✗×]/g, "").trim() || "확인 중";
    add({ id: `mcp${i}`, mcpName: s.name, col: i, row: 98, kind: "mcp", icon: "🔌",
          label: s.name.replace(/^plugin:[^:]+:/, ""),
          sub: `${s.source} · ${h}`,
          tech: `${s.name} — ${s.command}`,
          mcpRemovable: s.removable, mcpCommand: s.command,
          of: ALL, always: true });
  });

  // 업무 필터 목록 — 갈래에서 그대로 나온다
  const jobs = router.routes.map((r, i) => ({ id: `route${i}`, label: r.action, icon: ICON[r.action] || "▶", trigger: r.trigger }));

  return { nodes, edges, skills, jobs };
}

// ── 7. 위층: 누가 이 위키를 쓰나 ─────────────────────────────────
// 클로드 코드와 코덱스가 같은 규칙·같은 스킬을 보도록 묶여 있다.
// 여기도 짐작하지 않고 실제 파일이 있는지 확인해서 그린다.
function readAgents(homeDir, vault) {
  const shared = join(homeDir, "AGENTS.md");
  const codexCfg = join(homeDir, ".codex", "config.toml");
  const codexSkills = join(homeDir, ".agents", "skills");
  const claudeSkills = join(homeDir, ".claude", "skills");
  const handoff = join(vault, "wiki", "HANDOFF.md");
  const count = (p) => { try { return readdirSync(p).length; } catch { return 0; } };
  return {
    sharedRules: { path: shared, exists: exists(shared), lines: lineCount(read(shared)) },
    handoff: { path: handoff, exists: exists(handoff), lines: lineCount(read(handoff)) },
    claude: { skills: count(claudeSkills), path: claudeSkills },
    codex: { present: exists(codexCfg), skills: count(codexSkills), path: codexSkills, config: codexCfg },
  };
}

export function scanPipeline(vault, claudeHome) {
  const routerFile = join(claudeHome, "skills", "wiki", "SKILL.md");
  const settingsFile = join(claudeHome, "settings.json");
  const facts = {
    layers: readLayers(vault),
    router: readRoutes(routerFile, vault),
    hooks: readHooks(settingsFile),
    skills: readSkills(vault),
    gates: readGates(vault),
    mcp: listMcp(),
    agents: readAgents(dirname(claudeHome), vault),
  };
  return { ...facts, graph: buildGraph(facts, vault, claudeHome) };
}
