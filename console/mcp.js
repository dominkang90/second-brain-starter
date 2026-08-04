// MCP 서버 연결·해제.
//
// 여긴 설정 파일을 직접 안 고친다. `claude mcp` 명령을 대신 실행한다.
// ~/.claude.json은 클로드 코드가 실행 중에 계속 쓰는 49KB짜리 파일이라,
// 우리가 읽고→고치고→쓰는 사이에 클로드가 쓰면 서로 덮어쓴다.
// 파일 관리는 클로드 코드에게 맡기는 게 맞다.

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const CLAUDE_BIN = process.env.CLAUDE_BIN || "claude";
// 사용자가 등록한 MCP는 `~/.claude.json`에 있다 — `~/.claude/` 폴더 **안이 아니다.**
// (settings.json은 폴더 안, .claude.json은 홈 바로 밑. 헷갈리기 쉽다)
const USER_MCP_FILE = join(homedir(), ".claude.json");

// shell을 쓰지 않는다. shell:true로 인자를 넘기면 이어붙이기만 하고 escape를 안 해서,
// 이름에 `foo & del ...` 같은 걸 넣으면 다른 명령이 실행된다(명령 주입).
// claude는 진짜 실행 파일(claude.exe)이라 shell 없이 바로 부를 수 있다.
function run(args, timeout = 20000) {
  return new Promise((ok) => {
    execFile(CLAUDE_BIN, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      ok({ ok: !err, code: err?.code ?? 0, stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

// 그래도 이름은 한 번 더 좁힌다 — 여기로 들어오는 값은 화면에서 온다
const NAME_OK = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

// 내가 등록해서 직접 뗄 수 있는 것 — 파일에서 바로 읽는다 (빠르다)
function readUserMcp() {
  const out = new Map();
  try {
    const j = JSON.parse(readFileSync(USER_MCP_FILE, "utf8"));
    for (const [name, cfg] of Object.entries(j.mcpServers || {})) {
      out.set(name, {
        name, removable: true, transport: cfg.type || "stdio",
        command: [cfg.command, ...(cfg.args || [])].filter(Boolean).join(" "),
      });
    }
  } catch {}
  return out;
}

// 플러그인이 딸려 붙여주는 MCP까지 포함한 **진짜 목록**은 `claude mcp list`만 안다.
// (활성 플러그인이 전부 MCP를 제공하는 건 아니다 — 6개 중 2개만이었다)
// 다만 서버마다 접속을 확인하느라 몇 초 걸려서, 한 번 받아 두고 바뀔 때만 다시 받는다.
let cache = { at: 0, rows: [] };

export async function refreshMcp() {
  const r = await run(["mcp", "list"], 30000);
  const rows = [];
  for (const line of (r.stdout + "\n" + r.stderr).split(/\r?\n/)) {
    const m = line.match(/^(\S+):\s+(.+?)\s+-\s+(.+)$/);
    if (!m) continue;
    rows.push({ name: m[1], command: m[2].trim(), health: m[3].trim() });
  }
  cache = { at: Date.now(), rows };
  return rows;
}

export function listMcp() {
  const user = readUserMcp();
  const out = [];
  for (const row of cache.rows) {
    const mine = user.get(row.name);
    out.push({
      name: row.name,
      command: row.command,
      health: row.health,
      removable: !!mine,                                   // 플러그인이 준 건 개별로 못 뗀다
      source: mine ? "내가 등록" : "플러그인 제공",
      transport: mine?.transport || "-",
    });
    user.delete(row.name);
  }
  // 목록을 아직 못 받았거나(첫 실행) 접속 확인에 안 잡힌 것도 빠뜨리지 않는다
  for (const m of user.values()) out.push({ ...m, health: cache.at ? "확인 안 됨" : "확인 중", source: "내가 등록" });
  return { servers: out, checkedAt: cache.at ? new Date(cache.at).toISOString() : null };
}

// 실행 전에 "이 명령이 돕니다"를 그대로 보여주기 위한 것
export function planMcp(op) {
  if (op.kind === "remove") {
    if (!NAME_OK.test(op.name || "")) return { ok: false, error: "이름에 쓸 수 없는 글자가 있습니다" };
    return { ok: true, action: "remove", args: ["mcp", "remove", op.name, "-s", op.scope || "user"] };
  }
  if (op.kind === "add") {
    if (!NAME_OK.test(op.name || "")) return { ok: false, error: "이름은 영문·숫자와 . _ : - 만 쓸 수 있습니다" };
    let cfg;
    try { cfg = JSON.parse(op.json || ""); } catch { return { ok: false, error: "설정이 올바른 JSON이 아닙니다" }; }
    // 사람들이 흔히 복사해 오는 { "mcpServers": { "이름": {...} } } 껍데기를 벗긴다
    if (cfg.mcpServers && typeof cfg.mcpServers === "object") {
      const first = Object.entries(cfg.mcpServers)[0];
      if (!first) return { ok: false, error: "mcpServers 안이 비어 있습니다" };
      cfg = first[1];
    }
    if (!cfg.command && !cfg.url) return { ok: false, error: "command 또는 url이 있어야 합니다" };
    return { ok: true, action: "add", config: cfg,
             args: ["mcp", "add-json", op.name, JSON.stringify(cfg), "-s", op.scope || "user"] };
  }
  return { ok: false, error: "모르는 작업입니다" };
}

export async function applyMcp(op) {
  const plan = planMcp(op);
  if (!plan.ok) return plan;
  const r = await run(plan.args);
  const msg = (r.stdout + r.stderr).trim();
  if (!r.ok) return { ok: false, error: msg || `명령이 실패했습니다 (코드 ${r.code})` };
  await refreshMcp();   // 바뀌었으니 목록을 다시 받는다
  return { ok: true, action: plan.action, name: op.name, message: msg || "완료" };
}
