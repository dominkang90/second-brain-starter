// 작업(WorkItem) 저장소.
//
// 왜 필요한가: 지금까지는 오더를 시키면 끝나고 기록이 사라졌다. 다음에 이어서 하려면
// 처음부터 다시 설명해야 했다. 클로드 대화와 코덱스 작업은 언제든 바뀌거나 사라지므로,
// **지속성의 기준은 세션이 아니라 관제소의 작업**이다.
//
// 어디에 두나: 위키 밖(`<관제소>/work/`). 위키는 계속 읽기 전용으로 둔다.
// 한 작업 = 한 파일. 하나가 깨져도 나머지는 멀쩡하다.

import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

// 기획서의 상태 흐름을 이름 그대로 받아 둔다.
// 지금 실제로 쓰는 건 ready·running·paused·failed·completed 다섯이고,
// 나머지는 승인 게이트가 붙을 때를 위해 미리 열어 둔다 — 나중에 이름을 안 고치려고.
export const STATUSES = ["draft", "ready", "preview", "running", "needs_approval",
                         "paused", "failed", "cancelled", "completed"];

const 작업방 = (root) => join(root, "work");

function 준비(root) {
  const d = 작업방(root);
  if (!existsSync(d)) mkdirSync(d, { recursive: true });
  return d;
}

const 오늘 = () => {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
};

export function listWork(root) {
  const d = 작업방(root);
  let 파일들;
  try { 파일들 = readdirSync(d).filter((f) => /^work_\d{8}_\d{3}\.json$/.test(f)); } catch { return []; }
  const out = [];
  for (const f of 파일들) {
    try { out.push(JSON.parse(readFileSync(join(d, f), "utf8"))); } catch {}   // 깨진 건 건너뛴다
  }
  // 최근에 손댄 것이 먼저. 뭘 이어서 할지 고를 때 그게 자연스럽다.
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export function readWork(root, id) {
  if (!/^work_\d{8}_\d{3}$/.test(String(id || ""))) return null;   // 경로에 이상한 게 섞이지 않게
  try { return JSON.parse(readFileSync(join(작업방(root), `${id}.json`), "utf8")); } catch { return null; }
}

function 쓰기(root, w) {
  w.updatedAt = new Date().toISOString();
  writeFileSync(join(준비(root), `${w.id}.json`), JSON.stringify(w, null, 2) + "\n", "utf8");
  return w;
}

export function createWork(root, { title, goal } = {}) {
  if (!title || !String(title).trim()) return { ok: false, error: "무슨 일인지 제목이 있어야 합니다" };
  const 날 = 오늘();
  const 쓰인번호 = listWork(root)
    .filter((w) => w.id.startsWith(`work_${날}_`))
    .map((w) => Number(w.id.slice(-3)));
  const 번호 = String(Math.max(0, ...쓰인번호) + 1).padStart(3, "0");

  return 쓰기(root, {
    id: `work_${날}_${번호}`,
    title: String(title).trim(),
    goal: goal ? String(goal).trim() : "",
    status: "ready",
    nextAction: "",
    references: [],
    sessions: [],
    createdAt: new Date().toISOString(),
  });
}

export function updateWork(root, id, patch = {}) {
  const w = readWork(root, id);
  if (!w) return { ok: false, error: "그런 작업이 없습니다" };
  if (patch.status !== undefined && !STATUSES.includes(patch.status)) {
    return { ok: false, error: `모르는 상태입니다: ${patch.status}` };
  }
  // 고쳐도 되는 것만 받는다. id·createdAt·sessions는 여기서 안 건드린다.
  for (const k of ["title", "goal", "status", "nextAction", "references"]) {
    if (patch[k] !== undefined) w[k] = patch[k];
  }
  return 쓰기(root, w);
}

export function attachSession(root, id, { executor, sessionId } = {}) {
  const w = readWork(root, id);
  if (!w) return { ok: false, error: "그런 작업이 없습니다" };
  if (!executor || !sessionId) return { ok: false, error: "어느 도구의 어느 대화인지가 있어야 합니다" };
  // 같은 대화를 두 번 매달면 목록만 지저분해진다
  if (w.sessions.some((s) => s.executor === executor && s.sessionId === sessionId)) return w;
  w.sessions.push({ executor, sessionId, startedAt: new Date().toISOString() });
  return 쓰기(root, w);
}
