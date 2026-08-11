// 설정 파일을 고치는 쪽. 읽기(scan.js·pipeline.js)와 완전히 분리한다.
//
// 쓰기는 읽기와 위험도가 다르다. 그래서 네 가지를 반드시 거친다:
//   ① 미리보기 — 뭐가 바뀌는지 먼저 보여주고 확인받는다 (쓰지 않음)
//   ② 충돌 확인 — 내가 읽은 뒤 다른 세션이 고쳤으면 거부한다
//   ③ 백업     — 쓰기 전에 원본을 통째로 복사해 둔다
//   ④ 되돌리기 — 마지막 백업으로 복구한다

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, copyFileSync, statSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

// 한글·공백이 든 경로에서도 안전하게 (URL 인코딩 문제를 피한다)
const BACKUP_DIR = join(dirname(fileURLToPath(import.meta.url)), "backups");

export const hashOf = (text) => createHash("sha1").update(text, "utf8").digest("hex").slice(0, 12);

function readText(file) {
  const raw = readFileSync(file, "utf8");
  return { text: raw, nl: raw.includes("\r\n") ? "\r\n" : "\n", hash: hashOf(raw) };
}

// ── 갈래 표 읽기 ──────────────────────────────────────────────────
// | "이렇게 말하면" | **한다** | `절차파일` + `절차파일` |
const ROW = /^\|(.+)\|(.+)\|(.+)\|\s*$/;

export function readRouteTable(file) {
  const { text, nl, hash } = readText(file);
  const lines = text.split(/\r?\n/);
  const head = lines.findIndex((l) => l.trim().startsWith("|") && l.includes("사용자가"));
  if (head === -1) return { ok: false, error: "갈래 표를 찾지 못했습니다 (머리글 줄 없음)" };

  const start = head + 2; // 머리글 + |---| 구분선 다음부터
  let end = start;
  while (end < lines.length && lines[end].trim().startsWith("|")) end++;

  const rows = lines.slice(start, end).map((line, i) => {
    const m = line.match(ROW);
    if (!m) return { index: i, raw: line, trigger: "", action: "", sources: [] };
    return {
      index: i,
      raw: line,
      trigger: m[1].trim().replace(/^"|"$/g, ""),
      action: m[2].trim().replace(/\*\*/g, ""),
      sources: [...m[3].matchAll(/`([^`]+)`/g)].map((x) => x[1]),
    };
  });
  return { ok: true, file, hash, nl, lines, start, end, rows };
}

// 파일에 이미 쓰인 스타일(백슬래시 경로)에 맞춰 한 줄을 만든다
const buildRow = (r) =>
  `| "${r.trigger}" | **${r.action}** | ${(r.sources || [])
    .map((s) => "`" + s.replace(/\//g, "\\") + "`")
    .join(" + ")} |`;

// ── 바뀐 결과를 계산한다 (아직 쓰지 않는다) ───────────────────────
export function planEdit(file, op) {
  const t = readRouteTable(file);
  if (!t.ok) return t;
  const rows = [...t.rows];

  if (op.kind === "add") {
    if (!op.trigger || !op.action) return { ok: false, error: "부르는 말과 하는 일은 비울 수 없습니다" };
    rows.push({ trigger: op.trigger, action: op.action, sources: op.sources || [] });
  } else if (op.kind === "update") {
    if (!rows[op.index]) return { ok: false, error: "없는 줄입니다" };
    if (!op.trigger || !op.action) return { ok: false, error: "부르는 말과 하는 일은 비울 수 없습니다" };
    rows[op.index] = { trigger: op.trigger, action: op.action, sources: op.sources || [] };
  } else if (op.kind === "delete") {
    if (!rows[op.index]) return { ok: false, error: "없는 줄입니다" };
    if (rows.length <= 1) return { ok: false, error: "마지막 갈래는 지울 수 없습니다" };
    rows.splice(op.index, 1);
  } else {
    return { ok: false, error: "모르는 작업입니다" };
  }

  const after = [...t.lines.slice(0, t.start), ...rows.map(buildRow), ...t.lines.slice(t.end)].join(t.nl);
  return { ok: true, file, hash: t.hash, after, diff: lineDiff(t.lines, after.split(/\r?\n/)) };
}

// 바뀐 구간만 잘라 보여준다 (앞뒤로 같은 줄은 접는다)
function lineDiff(a, b) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  return {
    removed: a.slice(s, ea),
    added: b.slice(s, eb),
    context: { before: a.slice(Math.max(0, s - 2), s), after: a.slice(ea, ea + 2) },
    fromLine: s + 1,
  };
}

// ── 실제로 쓴다 ───────────────────────────────────────────────────
export function applyEdit(file, op, expectedHash) {
  const now = readText(file);
  // ② 충돌 확인 — 내가 미리보기를 본 뒤 누가 고쳤나?
  if (expectedHash && now.hash !== expectedHash) {
    return { ok: false, conflict: true, error: "그 사이에 파일이 바뀌었습니다. 다시 읽고 확인해 주세요." };
  }
  const plan = planEdit(file, op);
  if (!plan.ok) return plan;

  // ③ 백업
  const backup = backupFile(file);
  writeFileSync(file, plan.after, "utf8");
  return { ok: true, backup, hash: hashOf(plan.after) };
}

export function backupFile(file) {
  if (!existsSync(BACKUP_DIR)) mkdirSync(BACKUP_DIR, { recursive: true });
  // 20260802122721 (연월일시분초) — 15자를 자르면 끝에 점이 딸려온다
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const name = `${stamp}_${basename(file)}`;
  copyFileSync(file, join(BACKUP_DIR, name));
  writeFileSync(join(BACKUP_DIR, name + ".from"), file, "utf8"); // 어디서 온 파일인지
  return name;
}

// ── 훅 끄기 / 켜기 ────────────────────────────────────────────────
// settings.json에는 훅을 끄는 스위치가 없다. 빼는 수밖에 없어서,
// 뺀 훅을 이 앱이 disabled/hooks.json에 보관했다가 켤 때 되돌려 넣는다.
const DISABLED_FILE = join(dirname(fileURLToPath(import.meta.url)), "disabled", "hooks.json");

// 목록에서 위치(몇 번째)로 훅을 가리키면 하나만 빼도 번호가 밀린다.
// 명령 내용으로 id를 만들면 위치가 바뀌어도 같은 훅을 가리킨다.
const hookId = (event, matcher, command) => hashOf(`${event}|${matcher || ""}|${command}`);

function readDisabled() {
  try { return JSON.parse(readFileSync(DISABLED_FILE, "utf8")); } catch { return []; }
}
function writeDisabled(list) {
  const dir = dirname(DISABLED_FILE);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(DISABLED_FILE, JSON.stringify(list, null, 2), "utf8");
}

// 훅이 화면에 뿌리는 메시지를 이름으로 쓴다 (pipeline.js와 같은 방식)
function hookLabel(cmd) {
  const m = String(cmd).match(/\[([가-힣A-Za-z][^\]\\]{1,38})\]([^'"\\]{0,60})/);
  return m ? (m[1] + (m[2] || "")).trim() : String(cmd).slice(0, 50) + "…";
}

export function listHooks(settingsFile) {
  const { text, hash } = readText(settingsFile);
  let json;
  try { json = JSON.parse(text); } catch { return { ok: false, error: "settings.json을 읽지 못했습니다" }; }

  const on = [];
  for (const [event, groups] of Object.entries(json.hooks || {})) {
    for (const g of groups || []) {
      for (const h of g.hooks || []) {
        on.push({
          id: hookId(event, g.matcher, h.command), event, matcher: g.matcher || "",
          label: hookLabel(h.command), command: h.command, enabled: true,
        });
      }
    }
  }
  const off = readDisabled().map((d) => ({ ...d, label: hookLabel(d.hook.command), command: d.hook.command, enabled: false }));
  return { ok: true, hash, hooks: [...on, ...off] };
}

// 끌지 켤지 계산만 한다 (아직 쓰지 않는다)
export function planHookToggle(settingsFile, id) {
  const list = listHooks(settingsFile);
  if (!list.ok) return list;
  const target = list.hooks.find((h) => h.id === id);
  if (!target) return { ok: false, error: "그 훅을 찾지 못했습니다" };
  return {
    ok: true, hash: list.hash, action: target.enabled ? "disable" : "enable",
    hook: { label: target.label, event: target.event, matcher: target.matcher || "(전부)", command: target.command },
    remaining: list.hooks.filter((h) => h.enabled).length + (target.enabled ? -1 : 1),
  };
}

export function applyHookToggle(settingsFile, id, expectedHash) {
  const now = readText(settingsFile);
  if (expectedHash && now.hash !== expectedHash) {
    return { ok: false, conflict: true, error: "그 사이에 설정이 바뀌었습니다. 다시 읽고 확인해 주세요." };
  }
  let json;
  try { json = JSON.parse(now.text); } catch { return { ok: false, error: "settings.json을 읽지 못했습니다" }; }

  const disabled = readDisabled();
  const idx = disabled.findIndex((d) => d.id === id);
  let changed = null;

  if (idx >= 0) {
    // 켜기 — 보관소에서 꺼내 settings.json으로 되돌린다.
    // 껐을 때 그 훅이 묶음에 혼자 있었다면 묶음째 사라졌으므로, 원래 자리에 묶음을 다시 만든다.
    // (아무 묶음에나 합치면 훅은 돌아와도 구조가 달라진다 — 2026-08-02 실제로 겪음)
    const d = disabled[idx];
    json.hooks = json.hooks || {};
    const arr = (json.hooks[d.event] = json.hooks[d.event] || []);
    if (d.soleHook) {
      const g = d.matcher ? { matcher: d.matcher, hooks: [d.hook] } : { hooks: [d.hook] };
      arr.splice(Math.min(d.groupIndex ?? arr.length, arr.length), 0, g);
    } else {
      let group = arr.find((g) => (g.matcher || "") === (d.matcher || ""));
      if (!group) {
        group = d.matcher ? { matcher: d.matcher, hooks: [] } : { hooks: [] };
        arr.push(group);
      }
      group.hooks = group.hooks || [];
      group.hooks.splice(Math.min(d.hookIndex ?? group.hooks.length, group.hooks.length), 0, d.hook);
    }
    disabled.splice(idx, 1);
    changed = { action: "enable", label: hookLabel(d.hook.command) };
  } else {
    // 끄기 — settings.json에서 빼서 보관소로 옮긴다
    let found = null;
    for (const [event, groups] of Object.entries(json.hooks || {})) {
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        const hi = (g.hooks || []).findIndex((h) => hookId(event, g.matcher, h.command) === id);
        if (hi === -1) continue;
        // 켤 때 원래 자리로 돌려놓기 위해 위치를 함께 적어 둔다
        found = { event, matcher: g.matcher || "", hook: g.hooks[hi],
                  groupIndex: gi, hookIndex: hi, soleHook: g.hooks.length === 1 };
        g.hooks.splice(hi, 1);
        if (!g.hooks.length) groups.splice(gi, 1);          // 빈 묶음은 지운다
        if (!groups.length) delete json.hooks[event];        // 빈 이벤트도 지운다
        break;
      }
      if (found) break;
    }
    if (!found) return { ok: false, error: "그 훅을 찾지 못했습니다" };
    disabled.push({ id, ...found });
    changed = { action: "disable", label: hookLabel(found.hook.command) };
  }

  // 쓰기 전에 정말 올바른 JSON인지 한 번 더 확인한다 —
  // 이 파일이 깨지면 클로드 코드가 설정을 못 읽는다
  const out = JSON.stringify(json, null, 2) + "\n";
  try { JSON.parse(out); } catch { return { ok: false, error: "만들어진 설정이 올바르지 않아 쓰지 않았습니다" }; }

  const backup = backupFile(settingsFile);
  writeFileSync(settingsFile, out, "utf8");
  writeDisabled(disabled);
  return { ok: true, backup, ...changed, hash: hashOf(out) };
}

// pipeline.js가 꺼진 훅도 보여줄 수 있게 (안 보이면 다시 켤 수 없다)
export function disabledHooks() {
  return readDisabled().map((d) => ({ ...d, label: hookLabel(d.hook.command) }));
}

export function listBackups() {
  if (!existsSync(BACKUP_DIR)) return [];
  return readdirSync(BACKUP_DIR)
    .filter((f) => !f.endsWith(".from"))
    .map((f) => {
      let from = "";
      try { from = readFileSync(join(BACKUP_DIR, f + ".from"), "utf8"); } catch {}
      return { id: f, from, at: statSync(join(BACKUP_DIR, f)).mtime.toISOString() };
    })
    .sort((a, b) => b.id.localeCompare(a.id));
}

// ④ 되돌리기 — 되돌리기 전에도 지금 상태를 백업한다 (되돌리기의 되돌리기)
export function restoreBackup(id) {
  const src = join(BACKUP_DIR, id);
  if (!existsSync(src)) return { ok: false, error: "없는 백업입니다" };
  let target = "";
  try { target = readFileSync(src + ".from", "utf8").trim(); } catch {}
  if (!target || !existsSync(target)) return { ok: false, error: "되돌릴 원래 파일을 찾지 못했습니다" };
  const safety = backupFile(target);
  copyFileSync(src, target);
  return { ok: true, restored: target, safetyBackup: safety };
}
