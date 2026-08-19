// 클로드 코드·코덱스가 "지금 뭘 하는지" 읽는 쪽. 읽기 전용.
//
// 둘 다 세션마다 로그 파일을 남긴다:
//   클로드: ~/.claude/projects/<폴더>/<세션id>.jsonl
//   코덱스: ~/.codex/session_index.jsonl (스레드 목록) + ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl (턴별 상세)
//
// 파일이 계속 커지므로(특히 오래된 대화) 전체를 읽지 않고 **끝부분만** 읽는다.

import { readFileSync, readdirSync, statSync, openSync, readSync, closeSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const LIVE_MS = 20_000;     // 이 안에 갱신됐으면 "지금 하는 중"
const RECENT_MS = 5 * 60_000; // 코덱스 상세(모델 등)를 캘 대상으로 볼 기준

// 파일 전체를 안 읽고 끝의 일부만 읽는다 — 오래 돈 대화는 수 MB가 넘는다
function tail(path, maxBytes = 60_000) {
  const size = statSync(path).size;
  const start = Math.max(0, size - maxBytes);
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    return buf.toString("utf8");
  } finally { closeSync(fd); }
}

// 앞부분만 읽는다 — 코덱스 턴 파일은 하나가 수 MB라 통째로 열면 느리다
function head(path, maxBytes = 64_000) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(maxBytes);
    const n = readSync(fd, buf, 0, maxBytes, 0);
    return buf.toString("utf8", 0, n);
  } finally { closeSync(fd); }
}

// 코덱스 세션의 작업 폴더를 찾는다.
// session_index.jsonl에는 폴더 경로가 없고 턴 파일에만 있는데, 다행히
// **파일 이름에 세션 id가 들어 있어서**(rollout-...-<id>.jsonl) 파일을 열지 않고 고를 수 있다.
// 경로는 첫 줄(session_meta)에 있으니 앞부분만 읽으면 된다.
function codexCwds(codexHome, ids) {
  const out = new Map();
  if (!ids.size) return out;
  const 남은 = new Set(ids);
  const 볼폴더 = [join(codexHome, "sessions")];
  while (볼폴더.length && 남은.size) {
    let entries;
    const dir = 볼폴더.pop();
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { 볼폴더.push(p); continue; }
      if (!e.name.endsWith(".jsonl")) continue;
      const id = [...남은].find((x) => e.name.includes(x));
      if (!id) continue;
      남은.delete(id);
      try {
        const 첫줄 = head(p).split("\n")[0];
        const cwd = JSON.parse(첫줄)?.payload?.cwd;
        if (cwd) out.set(id, cwd);
      } catch {}
    }
  }
  return out;
}

const CLAUDE_MODEL_LABEL = {
  "claude-opus-5": "오퍼스 5", "claude-sonnet-5": "소네트 5", "claude-haiku-4-5-20251001": "하이쿠 4.5",
  "claude-fable-5": "페이블 5",
};

// 세션 폴더 이름(예: C--Users-사용자-WIKI)에서 사람이 알아볼 이름을 추정한다.
// 원래 경로의 \ 를 - 로 바꾼 것이라 완벽히 되돌릴 순 없지만, 마지막 조각 정도는 웬만하면 맞는다.
// 실제 cwd를 로그에서 찾으면(findCwdInText) 이 추정치 대신 그걸 우선 쓴다 — 훨씬 정확하다.
// 홈폴더 이름은 PC마다 다르다 — 하드코딩하지 않고 실제 홈폴더에서 가져온다
const 홈이름 = () => homedir().split(/[\\/]/).filter(Boolean).pop().toLowerCase();

function guessProject(folderName) {
  const guess = folderName.replace(/^([A-Za-z])--/, "$1:\\").replace(/-/g, "\\");
  const base = guess.split("\\").filter(Boolean).pop();
  if (!base || base.toLowerCase() === 홈이름()) return "홈 폴더 (특정 프로젝트 아님)";
  return base;
}

function projectFromCwd(cwd) {
  if (!cwd) return null;
  const base = cwd.split(/[\\/]/).filter(Boolean).pop();
  return !base || base.toLowerCase() === 홈이름() ? "홈 폴더 (특정 프로젝트 아님)" : base;
}

// 클로드 로그 줄 아무 데나에 박혀 있는 실제 작업 폴더를 찾는다 (폴더 이름 추정보다 정확하다)
function findCwd(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    let o;
    try { o = JSON.parse(lines[i]); } catch { continue; }
    if (typeof o?.cwd === "string" && o.cwd) return o.cwd;
  }
  return null;
}

export function scanClaude(claudeHome) {
  const dir = join(claudeHome, "projects");
  let folders;
  try { folders = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()); }
  catch { return []; }

  const out = [];
  for (const f of folders) {
    let files;
    try { files = readdirSync(join(dir, f.name)).filter((n) => n.endsWith(".jsonl")); }
    catch { continue; }

    for (const file of files) {
      const p = join(dir, f.name, file);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.size === 0) continue;

      let text;
      try { text = tail(p); } catch { continue; }
      const lines = text.split("\n").filter(Boolean);

      let model = null, kind = null, text2 = "";
      for (let i = lines.length - 1; i >= 0 && !(model && text2); i--) {
        let o;
        try { o = JSON.parse(lines[i]); } catch { continue; }
        if (!model && o?.message?.model && o.message.model !== "<synthetic>") model = o.message.model;
        if (!text2 && o?.type === "assistant" && Array.isArray(o.message?.content)) {
          for (const c of o.message.content) {
            if (text2) break;
            if (c.type === "tool_use") { kind = "tool"; text2 = c.name + (c.input?.file_path || c.input?.command ? " · " + String(c.input.file_path || c.input.command).slice(0, 60) : ""); }
            else if (c.type === "text" && c.text?.trim()) { kind = "say"; text2 = c.text.trim().slice(0, 140); }
          }
        }
      }

      // 이어가기·폴더 열기에 실제 경로가 필요해서 로그에서 진짜 cwd를 찾는다.
      // 못 찾으면 폴더 이름 추정으로 대신한다(이어가기는 못 하지만 표시는 된다).
      const cwd = findCwd(lines);
      out.push({
        app: "claude", id: file.replace(/\.jsonl$/, ""), project: projectFromCwd(cwd) || guessProject(f.name),
        cwd: cwd || null,
        model: model ? (CLAUDE_MODEL_LABEL[model] || model) : null,
        kind: kind || "-", text: text2 || "(아직 내용 없음)",
        updatedAt: new Date(st.mtimeMs).toISOString(),
        live: Date.now() - st.mtimeMs < LIVE_MS,
      });
    }
  }
  return out.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)).slice(0, 15);
}

function recentDayDirs(codexHome, days) {
  const out = [];
  const d = new Date();
  for (let i = 0; i < days; i++) {
    const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
    out.push(join(codexHome, "sessions", String(y), m, day));
    d.setDate(d.getDate() - 1);
  }
  return out;
}

// 코덱스 로그 한 덩이가 "어느 대화"에 속하는지 정한다.
//
// 실제 로그에서 확인한 것(2026-08-18):
//   root     → payload.id 있음, parent_thread_id **없음**
//   subagent → 둘 다 있음. parent가 진짜 부모 대화다
//
// 예전엔 parent_thread_id만 봐서, 사용자가 직접 연 대화(루트)가 통째로 버려졌다.
// 제일 중요한 걸 놓치고 보조 작업만 보여준 셈이다.
export function 코덱스스레드id(meta) {
  const p = meta?.payload;
  if (!p) return null;
  return p.parent_thread_id || p.id || null;
}

export function scanCodex(codexHome) {
  let lines;
  try { lines = readFileSync(join(codexHome, "session_index.jsonl"), "utf8").split("\n").filter(Boolean); }
  catch { return []; }

  // 파일이 시간순으로 계속 붙는 형태라, 뒤에 나온 게 최신이다
  const byId = new Map();
  for (const l of lines) {
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    if (o?.id) byId.set(o.id, o);
  }
  const items = [...byId.values()].sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)).slice(0, 12);

  // 모델·직전 행동까지 알아내려면 턴별 파일을 열어야 하는데, 전체 이력을 다 뒤지면 느리다.
  // 그래서 "최근에 갱신된 스레드"만, "최근 날짜 폴더"만 좁혀서 찾는다.
  const now = Date.now();
  const recentIds = new Set(items.filter((i) => now - new Date(i.updated_at).getTime() < RECENT_MS).map((i) => i.id));
  const detail = new Map();

  if (recentIds.size) {
    for (const dayDir of recentDayDirs(codexHome, 2)) {
      let files;
      try { files = readdirSync(dayDir).filter((n) => n.endsWith(".jsonl")); } catch { continue; }
      for (const file of files) {
        const p = join(dayDir, file);
        let st;
        try { st = statSync(p); } catch { continue; }
        if (now - st.mtimeMs > RECENT_MS) continue;   // 최근에 안 만져진 파일은 건너뛴다

        let text;
        try { text = readFileSync(p, "utf8"); } catch { continue; }   // 턴별 파일이라 보통 작다
        let threadId = null, model = null, subagent = false, lastEvent = "", cwd = null;
        for (const line of text.split("\n").filter(Boolean)) {
          let o;
          try { o = JSON.parse(line); } catch { continue; }
          if (o.type === "session_meta") {
            threadId = 코덱스스레드id(o);
            subagent = o.payload?.thread_source === "subagent";
          } else if (o.type === "turn_context") {
            model = o.payload?.model || model;
            cwd = o.payload?.cwd || cwd;
          } else if (o.type === "event_msg") {
            const t = o.payload?.type;
            if (t === "agent_message" && o.payload.message) {
              // 보조 판단(subagent)의 메시지는 원문이 JSON이라 그대로 보여주면 지저분하다 —
              // outcome을 뽑아 짧은 우리말로 바꾼다.
              const OUTCOME = { allow: "허용함", deny: "거절함", ask: "다시 물어봄" };
              let human = null;
              try {
                const j = JSON.parse(o.payload.message);
                if (j && typeof j === "object" && j.outcome) human = `보조 판단: ${OUTCOME[j.outcome] || j.outcome}`;
              } catch {}
              lastEvent = human || String(o.payload.message).slice(0, 140);
            } else if (t === "task_started" && !lastEvent) lastEvent = "작업을 시작함";
          }
        }
        if (threadId && recentIds.has(threadId)) {
          const prev = detail.get(threadId);
          if (!prev || st.mtimeMs > prev.mtimeMs) detail.set(threadId, { model, subagent, lastEvent, cwd, mtimeMs: st.mtimeMs });
        }
      }
    }
  }

  // 상세(detail)는 최근 것만 캐서 대부분 폴더 경로가 비어 있다.
  // 비어 있는 것만 파일 이름으로 찾아 채운다 — 이게 없으면 "폴더 보기" 버튼이 안 뜬다.
  const 못채운것 = new Set(items.filter((i) => !detail.get(i.id)?.cwd).map((i) => i.id));
  const 보충 = codexCwds(codexHome, 못채운것);

  return items.map((i) => {
    const d = detail.get(i.id);
    return {
      app: "codex", id: i.id, project: i.thread_name || "(이름 없음)",
      cwd: d?.cwd || 보충.get(i.id) || null,
      model: d?.model || null, kind: d?.subagent ? "판단" : "say",
      text: d?.lastEvent || "", updatedAt: i.updated_at,
      live: now - new Date(i.updated_at).getTime() < LIVE_MS,
    };
  });
}

export function scanActivity(claudeHome, codexHome) {
  return { scannedAt: new Date().toISOString(), claude: scanClaude(claudeHome), codex: scanCodex(codexHome) };
}
