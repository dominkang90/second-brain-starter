// 클로드에게 실제로 일을 시키는 쪽 ("오더").
//
// 지금까지의 편집(edit.js·mcp.js)은 AI를 안 불렀지만 여기는 진짜로 부른다.
// 그래서 성격이 다르다 — 오래 걸리고, 결과를 미리 알 수 없고, 파일을 고친다.
//
// 사용자 결정(2026-08-02): 중간에 묻지 않고 끝까지 돌린다.
// 되돌리기는 git에 기댄다 — 그래서 시작 전에 볼트가 깨끗한지 확인해 알려준다.

import { spawn, execFile } from "node:child_process";
import { randomUUID } from "node:crypto";

const CLAUDE_BIN = process.env.CLAUDE_BIN || "claude";

// 한 번에 하나만 돌린다. 둘이 동시에 같은 파일을 고치면 수습이 안 된다.
let current = null;
const subscribers = new Set();

export function subscribe(res) {
  subscribers.add(res);
  return () => subscribers.delete(res);
}

function emit(evt) {
  const line = `data: ${JSON.stringify(evt)}\n\n`;
  for (const res of subscribers) { try { res.write(line); } catch {} }
}

export function runState() {
  return current
    ? { running: true, id: current.id, sessionId: current.sessionId, label: current.label, prompt: current.prompt,
        startedAt: current.startedAt, lines: current.lines.slice(-200) }
    : { running: false };
}

// 오더 전에 볼트가 깨끗한지 본다. 안 깨끗하면 되돌릴 때 뭐가 내 변경인지 헷갈린다.
export function gitStatus(vault) {
  return new Promise((ok) => {
    execFile("git", ["-C", vault, "status", "--porcelain"], { windowsHide: true }, (err, stdout) => {
      if (err) return ok({ ok: false, error: "git 상태를 못 읽었습니다" });
      const rows = String(stdout).split(/\r?\n/).filter(Boolean);
      ok({ ok: true, clean: rows.length === 0, count: rows.length, sample: rows.slice(0, 8) });
    });
  });
}

// 오더 버튼이 클로드에게 허용하는 도구.
// 2026-08-18까지는 --dangerously-skip-permissions가 기본이라 위키 폴더에서 뭐든 할 수
// 있었다(파일 삭제·임의 셸 명령 포함). 원격 공격은 origin-guard로 막았지만, 내가 누른
// 오더까지 무제한일 이유는 없다.
//
// 실험으로 확인한 것(2026-08-18): 허용목록만 줘도 헤드리스(-p)에서 멈추지 않고,
// 목록 밖 도구를 시키면 파일을 안 건드리고 "승인이 필요하다"고 말하고 끝난다.
//
// 위키 일(읽고·정리하고·페이지 쓰기)은 이걸로 다 된다. 커밋은 관제소나 사람이 한다.
const 안전도구 = "Read,Glob,Grep,Write,Edit";

export function planRun(prompt, vault) {
  if (!prompt || !prompt.trim()) return { ok: false, error: "시킬 내용이 비어 있습니다" };
  // 세션 ID를 **우리가 먼저 정해서** 넘긴다.
  // 클로드가 알아서 만든 ID는 우리가 모르기 때문에, 나중에 "그거 이어서 해줘"를 못 한다.
  // 실험(2026-08-18): 이렇게 넘기면 그 ID로 세션 파일이 생기고, --resume으로 앞 대화를
  // 기억한 채 이어진다.
  const sessionId = randomUUID();
  return {
    ok: true,
    sessionId,
    args: ["-p", prompt.trim(),
           "--output-format", "stream-json", "--verbose",
           "--allowed-tools", 안전도구,
           "--permission-mode", "acceptEdits",
           "--session-id", sessionId,
           "--add-dir", vault],
    cwd: vault,
  };
}

// stream-json은 한 줄에 JSON 하나씩 나온다. 사람이 볼 만한 것만 골라 넘긴다.
function readEvent(obj) {
  if (obj.type === "system" && obj.subtype === "init") {
    return { kind: "start", text: `모델 ${obj.model || ""} · 도구 ${(obj.tools || []).length}개` };
  }
  if (obj.type === "assistant") {
    const out = [];
    for (const c of obj.message?.content || []) {
      if (c.type === "text" && c.text.trim()) out.push({ kind: "say", text: c.text.trim() });
      if (c.type === "tool_use") {
        const d = c.input?.file_path || c.input?.command || c.input?.pattern || c.input?.path || "";
        out.push({ kind: "tool", text: `${c.name}${d ? " · " + String(d).slice(0, 90) : ""}` });
      }
    }
    return out;
  }
  if (obj.type === "result") {
    return { kind: "done", text: obj.is_error ? `실패: ${obj.result || ""}` : (obj.result || "끝났습니다"),
             error: !!obj.is_error, turns: obj.num_turns, ms: obj.duration_ms, cost: obj.total_cost_usd };
  }
  return null;
}

export function startRun({ prompt, vault, label }) {
  if (current) return { ok: false, error: "이미 도는 오더가 있습니다. 끝나거나 멈춘 뒤에 다시 시켜주세요." };
  const plan = planRun(prompt, vault);
  if (!plan.ok) return plan;

  const id = String(Date.now());
  // stdin을 닫아 둔다 — 안 그러면 "3초 동안 입력이 없다"며 매번 3초를 버린다
  const child = spawn(CLAUDE_BIN, plan.args, {
    cwd: plan.cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  current = { id, sessionId: plan.sessionId, label: label || "오더", prompt: prompt.trim(), startedAt: Date.now(), child, lines: [] };

  const push = (e) => { current.lines.push(e); emit({ id, ...e }); };
  push({ kind: "start", text: `시작: ${prompt.trim()}` });

  let buf = "";
  child.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      const e = readEvent(obj);
      if (!e) continue;
      for (const one of Array.isArray(e) ? e : [e]) push(one);
    }
  });
  // 터미널 색상 코드(\e[31m 같은 것)가 그대로 화면에 새는 걸 막는다
  const clean = (s) => s.replace(/\[[0-9;]*m/g, "").trim();
  child.stderr.on("data", (c) => {
    const t = clean(c.toString("utf8"));
    if (t) push({ kind: "warn", text: t.slice(0, 300) });
  });
  child.on("error", (err) => { push({ kind: "done", text: `실행 못 함: ${err.message}`, error: true }); current = null; });
  child.on("close", (code) => {
    if (!current) return;
    if (!current.lines.some((l) => l.kind === "done")) {
      push({ kind: "done", text: code === 0 ? "끝났습니다" : `중단됨 (코드 ${code})`, error: code !== 0 });
    }
    current = null;
  });

  return { ok: true, id, sessionId: plan.sessionId, prompt: current.prompt };
}

export function stopRun() {
  if (!current) return { ok: false, error: "도는 오더가 없습니다" };
  try { current.child.kill(); } catch {}
  return { ok: true };
}
