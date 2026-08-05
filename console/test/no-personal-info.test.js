import { test } from "node:test";
import assert from "node:assert";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
// 숨겨야 하는 것만 넣는다: PC 사용자 이름, 개인 이메일, 실명.
// 깃허브 아이디는 저장소 주소에 이미 드러나 있는 공개 정보라 여기 넣지 않는다 —
// 넣으면 LICENSE의 저작권 표시(반드시 만든 사람을 적어야 한다)를 쓸 수 없다.
const 금지어 = ["rkdtk", "rkdtkdwhd", "강상종"];
const 건너뛸폴더 = new Set([".git", "node_modules", "logs", "backups", "disabled"]);

function 모든파일(dir) {
  let out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (건너뛸폴더.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out = out.concat(모든파일(p));
    else if (statSync(p).size < 2_000_000) out.push(p);
  }
  return out;
}

const 이파일 = fileURLToPath(import.meta.url);

test("저장소에 개인 정보가 하나도 없다", () => {
  const 걸린것 = [];
  for (const f of 모든파일(ROOT)) {
    if (f === 이파일) continue; // 금지어 목록 자체가 이 파일 안에 문자열로 있어 자기 자신은 검사에서 뺀다
    let text;
    try { text = readFileSync(f, "utf8"); } catch { continue; }
    for (const 말 of 금지어) {
      if (text.includes(말)) 걸린것.push(`${f} → "${말}"`);
    }
  }
  assert.deepStrictEqual(걸린것, [], "개인 정보가 남아 있다:\n" + 걸린것.join("\n"));
});
