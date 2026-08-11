// 설치 마법사의 뒷단. 환경을 점검하고, 무엇을 만들지 계획하고, 실제로 만든다.
// 쓰기 전에 계획(planInstall)을 먼저 보여주는 게 원칙이다 — 이 앱의 다른 기능과 같다.

import { execFile } from "node:child_process";
import { existsSync, readdirSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { paths, writeConfig } from "./config.js";

function run(cmd, args, timeout = 15000) {
  return new Promise((ok) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      ok({ ok: !err, out: String(stdout || "") + String(stderr || "") });
    });
  });
}

// 도구를 실행해 본다.
// 윈도우에서 npm으로 깐 명령은 진짜 실행파일이 아니라 `이름.cmd` 껍데기다.
// Node는 보안 때문에 .cmd를 직접 못 띄우므로(ENOENT/EINVAL) cmd.exe를 거쳐 부른다.
// 여기 들어오는 이름·인자는 전부 코드에 박힌 고정값이라 바깥 값이 섞일 일이 없다.
async function runTool(name, args, timeout = 15000) {
  const 직접 = await run(name, args, timeout);
  if (직접.ok || process.platform !== "win32") return 직접;
  return run(process.env.COMSPEC || "cmd.exe", ["/c", name, ...args], timeout);
}

export async function checkEnvironment() {
  const node = process.versions.node;
  const nodeOk = Number(node.split(".")[0]) >= 20;

  const claude = await runTool("claude", ["--version"]);
  const codex = await runTool("codex", ["--version"]);
  // 로그인 여부만 본다. 이 명령들의 출력에는 이메일·조직 이름이 들어 있어서
  // 화면에 그대로 내보내면 안 된다 — 안내 문구는 고정 문장으로만 쓴다.
  const cAuth = claude.ok ? await runTool("claude", ["auth", "status"]) : { ok: false, out: "" };
  const xAuth = codex.ok ? await runTool("codex", ["login", "status"]) : { ok: false, out: "" };
  const 클로드로그인 = cAuth.ok && cAuth.out.includes('"loggedIn": true');
  const 코덱스로그인 = xAuth.ok && /Logged in/i.test(xAuth.out);
  const git = await run("git", ["--version"]);

  const 씀 = (있나, 로그인) => 있나 ? (로그인 ? "쓸 수 있습니다" : "깔려 있는데 로그인이 안 돼 있습니다") : "없습니다";

  return [
    { key: "node", label: "Node.js", ok: nodeOk,
      hint: nodeOk ? `버전 ${node}` : "Node.js 20 이상이 필요합니다. nodejs.org에서 받으세요." },
    { key: "claude", label: "클로드 코드", ok: claude.ok && 클로드로그인, hint: 씀(claude.ok, 클로드로그인) },
    { key: "codex", label: "코덱스", ok: codex.ok && 코덱스로그인, hint: 씀(codex.ok, 코덱스로그인) },
    // 둘 중 하나만 있으면 된다. 화면은 이 줄 하나만 보고 다음으로 보낼지 정한다.
    { key: "ai", label: "AI 도구", ok: claude.ok || codex.ok,
      hint: claude.ok || codex.ok
        ? "위 도구로 위키를 정리합니다"
        : "클로드 코드나 코덱스 중 하나는 있어야 합니다." },
    { key: "git", label: "git (선택)", ok: git.ok,
      hint: git.ok ? git.out.trim() : "없어도 됩니다. 있으면 위키 변경 이력을 남길 수 있습니다." },
  ];
}

// 템플릿 폴더의 모든 파일을 상대경로로 훑는다
function 템플릿파일들(dir, base = dir) {
  let out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out = out.concat(템플릿파일들(p, base));
    else out.push(relative(base, p));
  }
  return out;
}

// 창구 스킬을 어디에 깔지 정한다.
// 클로드와 코덱스는 스킬 파일 형식이 같아서(SKILL.md + 이름·설명) 같은 파일을 양쪽에 둔다.
// 설정 폴더가 있는 도구에만 깐다 — 안 쓰는 도구 폴더를 새로 만들지 않는다.
export function routerTargets() {
  const P = paths();
  return [
    { tool: "클로드 코드", home: P.claudeHome },
    { tool: "코덱스", home: P.codexHome },
  ]
    .filter((t) => existsSync(t.home))
    .map((t) => {
      const path = join(t.home, "skills", "wiki", "SKILL.md");
      return { tool: t.tool, path, exists: existsSync(path) };
    });
}

export function planInstall({ vaultPath, mode }) {
  if (!vaultPath || !vaultPath.trim()) return { ok: false, error: "위키를 만들 위치를 정해주세요" };
  const P = paths();
  const routerSkills = routerTargets();

  if (mode === "connect") {
    if (!existsSync(vaultPath)) return { ok: false, error: "그 폴더가 없습니다" };
    return { ok: true, files: [], routerSkills };
  }

  // 새로 만들기 — 폴더가 비어 있어야 한다. 남의 파일을 덮어쓰면 안 된다.
  if (existsSync(vaultPath)) {
    let 안에든것 = [];
    try { 안에든것 = readdirSync(vaultPath); } catch {}
    if (안에든것.length) {
      return { ok: false, error: "그 폴더는 비어 있지 않습니다. 빈 폴더를 고르거나 '연결만 하기'를 쓰세요." };
    }
  }

  const src = join(P.templates, "vault");
  const files = 템플릿파일들(src).map((rel) => ({ path: rel, kind: "새로 만듦" }));
  return { ok: true, files, routerSkills };
}

export async function runInstall({ vaultPath, mode, withGit, withShortcuts }) {
  const plan = planInstall({ vaultPath, mode });
  if (!plan.ok) return plan;
  const P = paths();

  let created = 0;
  if (mode === "create") {
    const src = join(P.templates, "vault");
    for (const { path: rel } of plan.files) {
      const to = join(vaultPath, rel);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(src, rel), to);
      created++;
    }
  }

  // 창구 스킬은 볼트 경로를 박아 넣어야 해서 복사가 아니라 치환해서 쓴다.
  // 깔려 있는 AI 도구마다 한 벌씩 — 클로드와 코덱스가 같은 형식을 쓴다.
  const routerSrc = join(P.templates, "router-skill", "SKILL.md");
  if (existsSync(routerSrc)) {
    // {{CONSOLE}}은 이 프로그램을 푼 자리다 — 창구 스킬이 진단 명령을 부를 때 쓴다
    const text = readFileSync(routerSrc, "utf8")
      .replaceAll("{{VAULT}}", vaultPath)
      .replaceAll("{{CONSOLE}}", P.root);
    for (const { path: routerDst } of plan.routerSkills) {
      mkdirSync(dirname(routerDst), { recursive: true });
      // 이미 자기 창구를 쓰던 사람이 있을 수 있다. 말없이 날리지 않고 옆에 남긴다.
      if (existsSync(routerDst)) renameSync(routerDst, routerDst + ".백업");
      writeFileSync(routerDst, text, "utf8");
      created++;
    }
  }

  if (withGit) {
    await run("git", ["-C", vaultPath, "init", "-q"]);
  }
  if (withShortcuts) {
    await run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                             join(P.root, "scripts", "setup-shortcuts.ps1")], 30000);
  }

  writeConfig({ vaultPath });
  return { ok: true, created };
}
