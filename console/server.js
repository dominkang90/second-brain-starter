// 로컬 전용 웹서버. 위키 폴더를 읽어 화면에 넘긴다.
// 이 파일은 HTTP만 안다. 위키 형식은 scan.js 담당.

import { createServer } from "node:http";
import { readFileSync, watch, statSync, readdirSync } from "node:fs";
import { join, dirname, extname, resolve, sep, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { scanVault } from "./scan.js";
import { scanPipeline } from "./pipeline.js";
import { readRouteTable, planEdit, applyEdit, listBackups, restoreBackup,
         listHooks, planHookToggle, applyHookToggle } from "./edit.js";
import { listMcp, planMcp, applyMcp, refreshMcp } from "./mcp.js";
import { 바깥에서온요청인가 } from "./origin-guard.js";
import { startRun, stopRun, runState, planRun, gitStatus, subscribe as subscribeRun } from "./run.js";
import { scanActivity } from "./activity.js";
import { createWork, listWork, readWork, updateWork, attachSession } from "./work.js";
import { paths, readConfig, isInstalled } from "./config.js";
import { checkEnvironment, planInstall, runInstall } from "./setup.js";
import { diagnose, localDate } from "./diagnose.js";
import { saveReport, lastReports, readProposal, planTags, applyTags, loopPrompt, vaultStatus, strayChanges } from "./loop.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const P = paths();
// 위키 경로는 설치할 때 정해진다. 아직 없으면 빈 문자열 — 마법사 화면이 뜬다.
// 설치 마법사가 끝나면 이 값이 바뀐다 — 그래서 const가 아니다.
// 서버를 껐다 켜지 않아도 방금 만든 위키를 바로 읽어야 한다.
let VAULT = process.env.WIKI_PATH || readConfig()?.vaultPath || "";
const CLAUDE_HOME = process.env.CLAUDE_HOME || P.claudeHome;
const CODEX_HOME = process.env.CODEX_HOME || P.codexHome;
const PORT = Number(process.env.PORT) || 4173;

const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
const FILE_MIME = { ".png":"image/png", ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".gif":"image/gif",
  ".webp":"image/webp", ".svg":"image/svg+xml", ".mp4":"video/mp4", ".md":"text/plain", ".json":"text/plain" };
const IMG = /\.(png|jpe?g|gif|webp|svg)$/i;
const VIDEO = /\.(mp4|webm)$/i;

// 열어줄 곳을 좁게 정한다. 로컬 전용이라도 ../로 아무 데나 읽히면 안 되고,
// 설정 폴더를 통째로 열면 .credentials.json(로그인 토큰)까지 읽힌다 — 2026-08-02 실제로 새어서 좁힘.
// 설치 전에는 VAULT가 빈 문자열이다. resolve("")는 실행 폴더로 풀려서
// 허용 범위가 엉뚱하게 넓어지므로, 값이 있을 때만 넣는다.
let ROOTS = [];
function 허용범위다시계산() {
  ROOTS = [
    ...(VAULT ? [resolve(VAULT)] : []),          // 위키 전체
    resolve(join(CLAUDE_HOME, "skills")),        // 창구·절차 스킬만
  ];
}
허용범위다시계산();
const ALLOW_FILES = new Set([resolve(join(CLAUDE_HOME, "settings.json"))]);
// 그 안에 있더라도 비밀·잡음 파일은 막는다
const DENY = /(^|[\\/])(\.git|node_modules)([\\/]|$)|(^|[\\/])\.(credentials|env)|\.credentials\.json|history\.jsonl|\.last-update|mcp-needs-auth/i;

// 쓰기는 읽기보다 위험하다. 경로를 받지 않고 **고칠 수 있는 파일을 미리 정해 둔다.**
const EDITABLE = {
  router: join(CLAUDE_HOME, "skills", "wiki", "SKILL.md"),
  settings: join(CLAUDE_HOME, "settings.json"),
};

// 오더 내용의 첫 줄을 작업 제목으로 쓴다 — 사람이 목록에서 알아볼 수 있으면 된다
function 제목만들기(prompt) {
  const 첫줄 = String(prompt || "").trim().replace(String.fromCharCode(13), "").split(String.fromCharCode(10))[0];
  return 첫줄.slice(0, 60) || "이름 없는 작업";
}

function readBody(req) {
  return new Promise((ok, fail) => {
    let b = "";
    req.on("data", (c) => { b += c; if (b.length > 1e6) { req.destroy(); fail(new Error("본문이 너무 큽니다")); } });
    req.on("end", () => { try { ok(b ? JSON.parse(b) : {}); } catch { fail(new Error("본문을 읽지 못했습니다")); } });
    req.on("error", fail);
  });
}

function safePath(p) {
  if (!p) return null;
  const abs = resolve(p);
  if (DENY.test(abs)) return null;
  if (ALLOW_FILES.has(abs)) return abs;
  return ROOTS.some((r) => abs === r || abs.startsWith(r + sep)) ? abs : null;
}

// ── 위키 폴더 감시 ────────────────────────────────────────────────
// 파일이 바뀌면 열려 있는 화면들에 "바뀌었다"고 알린다.
// AI를 부르지 않고 Node가 파일만 보는 것이라 토큰이 들지 않는다.
const clients = new Set();
const NOISE = /(^|[\\/])(\.git|\.obsidian|graphify-out|node_modules)([\\/]|$)/;
let timer = null;

function notifyChanged(path) {
  if (timer) clearTimeout(timer);
  // 저장 한 번에 이벤트가 여러 개 오므로 잠깐 모았다 한 번만 알린다
  timer = setTimeout(() => {
    const msg = `data: ${JSON.stringify({ changed: path, at: Date.now() })}\n\n`;
    for (const res of clients) res.write(msg);
  }, 300);
}

function startWatch(target, opts, label) {
  try {
    watch(target, opts, (_event, filename) => {
      const name = filename ? String(filename) : "";
      if (NOISE.test(name)) return;
      if (name && !/\.(md|json)$/.test(name)) return;
      notifyChanged(name.split(/[\\/]/).pop() || label);
    });
    return true;
  } catch (err) {
    console.warn(`${label} 감시를 못 켰습니다(수동 새로고침은 계속 됩니다):`, err.message);
    return false;
  }
}

// 지식(볼트)과 절차(전역 설정) 양쪽을 다 지켜본다 —
// 파이프라인 화면이 설정 파일에서 뽑아낸 내용이라 설정이 바뀌어도 따라와야 한다
const watching = [
  startWatch(VAULT, { recursive: true }, "위키"),
  startWatch(join(CLAUDE_HOME, "settings.json"), {}, "settings.json"),
  startWatch(join(CLAUDE_HOME, "skills", "wiki"), { recursive: true }, "창구 스킬"),
].filter(Boolean).length;
console.log(`감시 중(${watching}곳) — 위키나 설정이 바뀌면 화면이 알아서 갱신됩니다`);

// MCP 목록은 `claude mcp list`가 서버마다 접속을 확인하느라 몇 초 걸린다.
// 시작할 때 한 번 받아 두고, 바뀔 때만 다시 받는다.
refreshMcp().then((rows) => console.log(`MCP 도구 ${rows.length}개 확인`)).catch(() => {});

const server = createServer((req, res) => {
  // 내 PC에서만 쓴다 — 바깥에서 들어오는 요청은 받지 않는다
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // 바깥 웹페이지가 이 서버에 명령하지 못하게 막는다.
  // 화면 파일(/)은 그대로 두고, 일을 시키는 통로(/api)만 잠근다.
  if (url.pathname.startsWith("/api/") && 바깥에서온요청인가(req, PORT)) {
    res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "바깥에서 온 요청은 받지 않습니다" }));
    return;
  }

  // ── 설치 마법사 ────────────────────────────────────────────────
  // 위키가 아직 없을 때 쓰는 통로. 다른 API는 위키가 있다고 치고 도니까 이게 맨 앞이다.
  if (url.pathname.startsWith("/api/setup")) {
    const send = (o, code = 200) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(o));
    };
    const act = url.pathname.slice("/api/setup".length).replace(/^\//, "");

    if (act === "state") return send({ ok: true, installed: isInstalled(), vaultPath: VAULT || null, home: P.home });
    if (act === "check") return checkEnvironment().then((rows) => send({ ok: true, rows }));

    if (req.method !== "POST") return send({ ok: false, error: "POST로 보내주세요" }, 405);
    readBody(req)
      .then(async (body) => {
        if (act === "plan") return send(planInstall(body));
        if (act === "install") {
          const r = await runInstall(body);
          // 방금 만든 위키를 바로 읽을 수 있게 갈아끼운다.
          // 이게 없으면 마법사를 끝내고 들어간 관제소가 텅 비어 있다.
          if (r.ok) {
            VAULT = body.vaultPath;
            허용범위다시계산();
            startWatch(VAULT, { recursive: true }, "위키");
          }
          return send(r);
        }
        return send({ ok: false, error: "모르는 요청입니다" }, 404);
      })
      .catch((err) => send({ ok: false, error: err.message }, 400));
    return;
  }

  if (url.pathname === "/api/data") {
    try {
      const data = scanVault(VAULT);
      data.pipeline = scanPipeline(VAULT, CLAUDE_HOME);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: String(err && err.message ? err.message : err), vault: VAULT }));
    }
    return;
  }

  // 클로드·코덱스가 지금 뭘 하는지 (읽기 전용, 다른 세션이 남긴 로그를 읽는다)
  if (url.pathname === "/api/activity") {
    try {
      const data = scanActivity(CLAUDE_HOME, CODEX_HOME);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: String(err?.message || err) }));
    }
    return;
  }

  // 활동 탭에서 나온 경로는 볼트 밖(다른 프로젝트 폴더)일 수 있다 — 여기만 별도로 연다.
  // 내용을 읽어 돌려주는 게 아니라 탐색기/터미널을 띄우는 것뿐이라 위험도가 /api/peek와 다르다.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (url.pathname === "/api/activity/open-folder" || url.pathname === "/api/activity/resume") {
    const send = (o, code = 200) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(o));
    };
    if (req.method !== "POST") return send({ ok: false, error: "POST로 보내주세요" }, 405);

    readBody(req)
      .then((body) => {
        if (url.pathname === "/api/activity/open-folder") {
          const dir = String(body.path || "");
          try { if (!statSync(dir).isDirectory()) throw 0; } catch { return send({ ok: false, error: "폴더가 없습니다" }, 404); }
          spawn("cmd", ["/c", "start", "", dir], { detached: true, stdio: "ignore" }).unref();
          return send({ ok: true });
        }
        // 이어가기 — claude --resume <id> / codex resume <id> 를 새 터미널 창에서 띄운다
        const app = body.app === "codex" ? "codex" : body.app === "claude" ? "claude" : null;
        const id = String(body.id || "");
        const cwd = body.cwd ? String(body.cwd) : null;
        if (!app) return send({ ok: false, error: "모르는 앱입니다" }, 400);
        if (!UUID_RE.test(id)) return send({ ok: false, error: "세션 id 형식이 이상합니다" }, 400);
        if (cwd && cwd.includes('"')) return send({ ok: false, error: "경로가 이상합니다" }, 400);

        const inner = app === "claude" ? `claude --resume ${id}` : `codex resume ${id}`;
        const args = ["/c", "start", app === "claude" ? "클로드 이어가기" : "코덱스 이어가기"];
        if (cwd) args.push("/D", cwd);
        args.push("cmd", "/k", inner);
        try {
          spawn("cmd", args, { detached: true, stdio: "ignore" }).unref();
          return send({ ok: true });
        } catch (err) { return send({ ok: false, error: err.message }, 500); }
      })
      .catch((err) => send({ ok: false, error: err.message }, 400));
    return;
  }

  // ── 오더 (클로드에게 실제로 일 시키기) ───────────────────────────
  // ── 루프 (진단 → 처방) ───────────────────────────────────────
  // ── 작업(WorkItem) ───────────────────────────────────────────
  // 오더는 사라져도 작업은 남는다. "그거 이어서 해줘"의 근거가 여기다.
  if (url.pathname.startsWith("/api/work")) {
    const send = (o, code = 200) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(o));
    };
    const act = url.pathname.slice("/api/work".length).replace(/^\//, "");
    if (act === "list") return send({ ok: true, items: listWork(P.root) });
    if (req.method !== "POST") return send({ ok: false, error: "POST로 보내주세요" }, 405);
    readBody(req)
      .then((body) => {
        if (act === "create") return send(createWork(P.root, body));
        if (act === "update") return send(updateWork(P.root, body.id, body.patch || {}));
        return send({ ok: false, error: "모르는 요청입니다" }, 404);
      })
      .catch((err) => send({ ok: false, error: err.message }, 400));
    return;
  }

  if (url.pathname.startsWith("/api/loop")) {
    const send = (o, code = 200) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(o));
    };
    const act = url.pathname.slice("/api/loop".length).replace(/^\//, "");
    try {
      if (act === "diagnose") {
        // 계산만 한다 — 아무것도 쓰지 않으니 몇 번을 눌러도 안전하다
        return send({ ok: true, ...diagnose(VAULT), 지난보고서: lastReports(VAULT, 2) });
      }
      if (req.method !== "POST") return send({ ok: false, error: "POST로 보내주세요" }, 405);
      readBody(req)
        .then((body) => {
          if (act === "report") return send(saveReport(VAULT, diagnose(VAULT)));
          if (act === "ai/prompt") {
            const 날짜 = localDate();
            const 결과 = diagnose(VAULT);
            return vaultStatus(VAULT).then((g) =>
              send({ ok: true, 날짜, prompt: loopPrompt(VAULT, 결과, 날짜), 전줄: g.줄 }));
          }
          if (act === "ai/check") {
            // vaultStatus가 실패하면 g.ok===false에 g.줄=[]가 온다. 그걸 그대로 strayChanges에
            // 넘기면 "딴 것 0건"이 되어 화면에 "깨끗함"으로 보인다 — 확인 못 한 것과
            // 확인해서 깨끗한 것은 구분해야 한다(이 감시가 --dangerously-skip-permissions를
            // 막는 유일한 그물이라서다).
            return vaultStatus(VAULT).then((g) => {
              if (!g.ok) return send({ ok: false, 확인못함: true, error: g.error });
              return send({ ok: true, ...strayChanges(body.전줄, g.줄, body.날짜) });
            });
          }
          if (act === "tags/plan") {
            const p = body.제안 || readProposal(VAULT, body.날짜);
            if (p.ok === false) return send(p, 400);
            return send({ ...planTags(VAULT, p), 후보: p.후보 || [] });
          }
          if (act === "tags/apply") {
            const p = body.제안 || readProposal(VAULT, body.날짜);
            if (p.ok === false) return send(p, 400);
            return send(applyTags(VAULT, p));
          }
          return send({ ok: false, error: "모르는 요청입니다" }, 404);
        })
        .catch((err) => send({ ok: false, error: err.message }, 400));
      return;
    } catch (err) {
      return send({ ok: false, error: String(err && err.message ? err.message : err) }, 500);
    }
  }

  if (url.pathname.startsWith("/api/run")) {
    const send = (o, code = 200) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(o));
    };
    const act = url.pathname.slice("/api/run".length).replace(/^\//, "");

    // 진행 상황을 흘려보내는 통로
    if (act === "stream") {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8",
                           "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write("retry: 2000\n\n");
      const off = subscribeRun(res);
      req.on("close", off);
      return;
    }
    if (act === "state") return send({ ok: true, ...runState() });
    if (act === "check") return gitStatus(VAULT).then((g) => send({ ok: true, git: g }));

    if (req.method !== "POST") return send({ ok: false, error: "POST로 보내주세요" }, 405);
    readBody(req)
      .then(async (body) => {
        if (act === "preview") {
          const p = planRun(String(body.prompt || ""), VAULT);
          if (!p.ok) return send(p);
          return send({ ...p, git: await gitStatus(VAULT) });
        }
        if (act === "start") {
          const r = startRun({ prompt: String(body.prompt || ""), vault: VAULT, label: body.label });
          // 오더는 반드시 어떤 작업에 속한다. 안 그러면 끝나는 순간 기록이 사라져
          // 다음에 이어서 할 방법이 없다. 작업을 안 고르면 새로 하나 만든다.
          if (r.ok) {
            const w = body.workId ? readWork(P.root, body.workId)
                                  : createWork(P.root, { title: 제목만들기(body.prompt) });
            if (w && w.id) {
              attachSession(P.root, w.id, { executor: "claude", sessionId: r.sessionId });
              updateWork(P.root, w.id, { status: "running" });
              r.workId = w.id;
            }
          }
          return send(r);
        }
        if (act === "stop") return send(stopRun());
        return send({ ok: false, error: "모르는 요청입니다" }, 404);
      })
      .catch((err) => send({ ok: false, error: err.message }, 400));
    return;
  }

  // ── 편집 ────────────────────────────────────────────────────────
  // 경로를 받지 않는다. what="router" 처럼 미리 정해 둔 대상만 고친다.
  if (url.pathname.startsWith("/api/edit/")) {
    const send = (o, code = 200) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(o));
    };
    const act = url.pathname.slice("/api/edit/".length);

    if (act === "backups") return send({ ok: true, backups: listBackups() });
    if (act === "mcp") return send({ ok: true, ...listMcp() });

    if (req.method !== "POST") return send({ ok: false, error: "POST로 보내주세요" }, 405);

    readBody(req)
      .then(async (body) => {
        if (act === "restore") return send(restoreBackup(String(body.id || "")));
        // MCP는 파일을 직접 안 고치고 `claude mcp` 명령을 대신 실행한다
        if (act === "mcp-preview") return send(planMcp(body.op || {}));
        if (act === "mcp-apply") return send(await applyMcp(body.op || {}));
        if (act === "mcp-refresh") { await refreshMcp(); return send({ ok: true, ...listMcp() }); }

        const file = EDITABLE[body.what];
        if (!file) return send({ ok: false, error: "고칠 수 없는 대상입니다" }, 400);

        if (act === "rows") {
          const t = readRouteTable(file);
          return send(t.ok ? { ok: true, hash: t.hash, rows: t.rows } : t);
        }
        // 훅 켜고 끄기 — 대상은 settings.json 하나뿐
        if (act === "hooks") return send(listHooks(file));
        if (act === "hook-preview") return send(planHookToggle(file, String(body.id || "")));
        if (act === "hook-apply") return send(applyHookToggle(file, String(body.id || ""), body.hash));
        // ① 미리보기 — 계산만 하고 쓰지 않는다
        if (act === "preview") return send(planEdit(file, body.op || {}));
        // ②③ 충돌 확인 + 백업 후 쓰기
        if (act === "apply") return send(applyEdit(file, body.op || {}, body.hash));
        return send({ ok: false, error: "모르는 요청입니다" }, 404);
      })
      .catch((err) => send({ ok: false, error: err.message }, 400));
    return;
  }

  // 상자를 눌렀을 때 보여줄 내용 — 파일이면 앞부분, 폴더면 안에 뭐가 있는지
  if (url.pathname === "/api/peek") {
    const abs = safePath(url.searchParams.get("path"));
    const send = (o, code = 200) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(o));
    };
    if (!abs) return send({ error: "볼트 밖 경로는 열 수 없습니다" }, 403);
    let st;
    try { st = statSync(abs); } catch { return send({ error: "없는 경로입니다", path: abs }, 404); }

    if (st.isDirectory()) {
      let entries = [];
      try {
        entries = readdirSync(abs, { withFileTypes: true })
          .filter((e) => !e.name.startsWith("."))
          .slice(0, 200)
          .map((e) => {
            const p = join(abs, e.name);
            let size = 0;
            try { size = e.isFile() ? statSync(p).size : 0; } catch {}
            return { name: e.name, path: p, dir: e.isDirectory(),
                     img: IMG.test(e.name), video: VIDEO.test(e.name), size };
          })
          .sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
      } catch {}
      return send({ kind: "dir", path: abs, name: basename(abs), entries });
    }

    if (IMG.test(abs) || VIDEO.test(abs)) return send({ kind: "media", path: abs, name: basename(abs), size: st.size });
    let text = "";
    try { text = readFileSync(abs, "utf8").slice(0, 4000); } catch { text = "(읽지 못했습니다)"; }
    return send({ kind: "text", path: abs, name: basename(abs), size: st.size, text });
  }

  // 이미지·영상 원본 (미리보기용)
  if (url.pathname === "/api/file") {
    const abs = safePath(url.searchParams.get("path"));
    if (!abs) { res.writeHead(403); return res.end("볼트 밖 경로"); }
    try {
      const body = readFileSync(abs);
      res.writeHead(200, { "Content-Type": FILE_MIME[extname(abs).toLowerCase()] || "application/octet-stream" });
      return res.end(body);
    } catch { res.writeHead(404); return res.end("없음"); }
  }

  // 탐색기/기본 프로그램으로 실제로 열기 (내 PC에서만 도는 도구라 가능)
  if (url.pathname === "/api/open") {
    const abs = safePath(url.searchParams.get("path"));
    const reveal = url.searchParams.get("reveal") === "1";
    const done = (o, code = 200) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(o));
    };
    if (!abs) return done({ ok: false, error: "볼트 밖 경로는 열 수 없습니다" }, 403);
    try {
      if (reveal) spawn("explorer.exe", ["/select,", abs], { detached: true, stdio: "ignore" }).unref();
      else spawn("cmd", ["/c", "start", "", abs], { detached: true, stdio: "ignore" }).unref();
      return done({ ok: true, path: abs });
    } catch (err) { return done({ ok: false, error: err.message }, 500); }
  }

  // 화면이 여기에 붙어 있으면, 위키가 바뀔 때마다 알림을 받는다
  if (url.pathname === "/api/stream") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write("retry: 2000\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }

  const file = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
  try {
    const body = readFileSync(join(__dirname, "public", file));
    res.writeHead(200, { "Content-Type": (MIME[extname(file)] || "text/plain") + "; charset=utf-8" });
    res.end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("없는 주소입니다");
  }
});

// 127.0.0.1로만 열어 외부 접근을 막는다
server.listen(PORT, "127.0.0.1", () => {
  console.log(`위키 관제소: http://localhost:${PORT}`);
  console.log(`읽는 볼트: ${VAULT}`);
});
