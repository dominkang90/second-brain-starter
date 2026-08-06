// 이 앱이 쓰는 경로를 한곳에서 정한다.
// 개인 PC 경로를 코드에 박지 않는다 — 홈폴더에서 자동으로 찾는다.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));   // .../second-brain-starter

export function paths() {
  return {
    home: homedir(),
    // 테스트에서 갈아끼울 수 있게 환경 변수를 먼저 본다.
    // 특히 claudeHome은 설치할 때 실제로 파일을 쓰는 곳이라,
    // 이 통로가 없으면 테스트가 사용자의 진짜 설정을 덮어쓴다.
    claudeHome: process.env.SBS_CLAUDE_HOME || join(homedir(), ".claude"),
    codexHome: process.env.SBS_CODEX_HOME || join(homedir(), ".codex"),
    configFile: process.env.SBS_CONFIG || join(ROOT, "config.json"),
    root: ROOT,
    templates: join(ROOT, "templates"),
  };
}

export function readConfig() {
  try {
    const j = JSON.parse(readFileSync(paths().configFile, "utf8"));
    return j && typeof j.vaultPath === "string" ? j : null;
  } catch { return null; }
}

export function writeConfig(cfg) {
  const f = paths().configFile;
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(cfg, null, 2) + "\n", "utf8");
}

// 설정에 경로가 있어도 그 폴더가 사라졌을 수 있다 — 실제로 있는지까지 본다
export function isInstalled() {
  const c = readConfig();
  return !!(c && existsSync(c.vaultPath));
}
