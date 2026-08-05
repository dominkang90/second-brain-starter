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

export async function checkEnvironment() {
  const node = process.versions.node;
  const nodeOk = Number(node.split(".")[0]) >= 20;

  const claude = await run("claude", ["--version"]);
  const auth = claude.ok ? await run("claude", ["auth", "status"]) : { ok: false, out: "" };
  const git = await run("git", ["--version"]);

  // 로그인 여부만 본다. auth status 출력에는 이메일·조직 이름이 들어 있어서
  // 화면에 그대로 내보내면 안 된다 — 안내 문구는 고정 문장으로만 쓴다.
  const 로그인됨 = auth.ok && auth.out.includes('"loggedIn": true');

  return [
    { key: "node", label: "Node.js", ok: nodeOk,
      hint: nodeOk ? `버전 ${node}` : "Node.js 20 이상이 필요합니다. nodejs.org에서 받으세요." },
    { key: "claude", label: "클로드 코드", ok: claude.ok,
      hint: claude.ok ? claude.out.trim().split("\n")[0] : "claude 명령을 찾을 수 없습니다. 클로드 코드를 설치하세요." },
    { key: "auth", label: "클로드 로그인", ok: 로그인됨,
      hint: 로그인됨 ? "로그인돼 있습니다" : "터미널에서 claude auth login 을 실행하세요." },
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

export function planInstall({ vaultPath, mode }) {
  if (!vaultPath || !vaultPath.trim()) return { ok: false, error: "위키를 만들 위치를 정해주세요" };
  const P = paths();
  const routerSkill = join(P.claudeHome, "skills", "wiki", "SKILL.md");

  if (mode === "connect") {
    if (!existsSync(vaultPath)) return { ok: false, error: "그 폴더가 없습니다" };
    return { ok: true, files: [], routerSkill: { path: routerSkill, exists: existsSync(routerSkill) } };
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
  return { ok: true, files, routerSkill: { path: routerSkill, exists: existsSync(routerSkill) } };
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

  // 창구 스킬은 볼트 경로를 박아 넣어야 해서 복사가 아니라 치환해서 쓴다
  const routerSrc = join(P.templates, "router-skill", "SKILL.md");
  const routerDst = join(P.claudeHome, "skills", "wiki", "SKILL.md");
  if (existsSync(routerSrc)) {
    mkdirSync(dirname(routerDst), { recursive: true });
    // 이미 자기 창구를 쓰던 사람이 있을 수 있다. 말없이 날리지 않고 옆에 남긴다.
    if (existsSync(routerDst)) renameSync(routerDst, routerDst + ".백업");
    const text = readFileSync(routerSrc, "utf8").replaceAll("{{VAULT}}", vaultPath);
    writeFileSync(routerDst, text, "utf8");
    created++;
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
