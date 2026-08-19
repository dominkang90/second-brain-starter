import { test } from "node:test";
import assert from "node:assert";
import { planRun } from "../run.js";

const 볼트 = "C:\\아무데나\\WIKI";

test("위험한 권한 무시 플래그를 쓰지 않는다", () => {
  // 2026-08-18까지는 --dangerously-skip-permissions가 기본이었다.
  // 원격 공격을 막았어도 내가 누른 오더까지 무제한이면 위험하다.
  const p = planRun("아무거나", 볼트);
  assert.ok(!p.args.includes("--dangerously-skip-permissions"),
    "권한 무시 플래그가 다시 들어왔다");
});

test("쓸 수 있는 도구를 명시해서 넘긴다", () => {
  const p = planRun("아무거나", 볼트);
  const i = p.args.indexOf("--allowed-tools");
  assert.ok(i !== -1, "허용 도구 목록이 없다");
  const 목록 = p.args[i + 1].split(",");
  for (const 필요한것 of ["Read", "Glob", "Grep", "Write", "Edit"]) {
    assert.ok(목록.includes(필요한것), `${필요한것}이 빠졌다 — 위키 정리가 안 된다`);
  }
});

test("셸과 네트워크는 허용하지 않는다", () => {
  // 이게 열려 있으면 파일 삭제·임의 명령이 가능하다.
  const 목록 = planRun("아무거나", 볼트).args[planRun("아무거나", 볼트).args.indexOf("--allowed-tools") + 1];
  for (const 위험한것 of ["Bash", "WebFetch", "WebSearch"]) {
    assert.ok(!목록.includes(위험한것), `${위험한것}이 허용됐다`);
  }
});

test("볼트 밖은 건드릴 수 없게 작업 폴더를 볼트로 고정한다", () => {
  const p = planRun("아무거나", 볼트);
  assert.strictEqual(p.cwd, 볼트);
  assert.strictEqual(p.args[p.args.indexOf("--add-dir") + 1], 볼트);
});

test("빈 내용은 거부한다", () => {
  assert.strictEqual(planRun("", 볼트).ok, false);
  assert.strictEqual(planRun("   ", 볼트).ok, false);
});
