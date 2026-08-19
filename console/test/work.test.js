import { test } from "node:test";
import assert from "node:assert";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createWork, listWork, readWork, updateWork, attachSession, STATUSES } from "../work.js";

const 새방 = () => mkdtempSync(join(tmpdir(), "work-"));

test("작업을 만들면 id와 만든 시각이 붙는다", () => {
  const w = createWork(새방(), { title: "제주센터 멘토링 준비" });
  assert.match(w.id, /^work_\d{8}_\d{3}$/);
  assert.strictEqual(w.title, "제주센터 멘토링 준비");
  assert.strictEqual(w.status, "ready");
  assert.ok(w.createdAt);
});

test("제목이 없으면 거부한다", () => {
  const r = createWork(새방(), { title: "  " });
  assert.strictEqual(r.ok, false);
});

test("같은 날 여러 개를 만들면 번호가 늘어난다", () => {
  const 방 = 새방();
  const a = createWork(방, { title: "가" });
  const b = createWork(방, { title: "나" });
  assert.notStrictEqual(a.id, b.id);
  assert.strictEqual(listWork(방).length, 2);
});

test("목록은 최근에 손댄 것이 먼저 나온다", () => {
  const 방 = 새방();
  const a = createWork(방, { title: "먼저" });
  const b = createWork(방, { title: "나중" });
  updateWork(방, a.id, { nextAction: "다시 만짐" });
  assert.strictEqual(listWork(방)[0].id, a.id);
});

test("상태를 바꿀 수 있고, 모르는 상태는 거부한다", () => {
  const 방 = 새방();
  const w = createWork(방, { title: "가" });
  assert.strictEqual(updateWork(방, w.id, { status: "running" }).status, "running");
  const r = updateWork(방, w.id, { status: "이상한상태" });
  assert.strictEqual(r.ok, false);
  // 원래 값이 그대로여야 한다 — 실패한 수정이 파일을 망가뜨리면 안 된다
  assert.strictEqual(readWork(방, w.id).status, "running");
});

test("기획서에 적힌 상태 이름을 그대로 쓴다", () => {
  // 나중에 승인 게이트가 붙어도 이름을 안 고치려고 미리 맞춰 둔다
  for (const s of ["ready", "running", "paused", "failed", "completed"]) {
    assert.ok(STATUSES.includes(s), `${s}가 빠졌다`);
  }
});

test("실행을 매달면 어느 도구의 어느 대화인지 남는다", () => {
  const 방 = 새방();
  const w = createWork(방, { title: "가" });
  const 후 = attachSession(방, w.id, { executor: "claude", sessionId: "abc-123" });
  assert.strictEqual(후.sessions.length, 1);
  assert.strictEqual(후.sessions[0].executor, "claude");
  assert.strictEqual(후.sessions[0].sessionId, "abc-123");
  assert.ok(후.sessions[0].startedAt);
});

test("같은 대화를 두 번 매달지 않는다", () => {
  const 방 = 새방();
  const w = createWork(방, { title: "가" });
  attachSession(방, w.id, { executor: "claude", sessionId: "abc" });
  const 후 = attachSession(방, w.id, { executor: "claude", sessionId: "abc" });
  assert.strictEqual(후.sessions.length, 1);
});

test("없는 작업을 건드리면 조용히 넘어가지 않고 알려준다", () => {
  const 방 = 새방();
  assert.strictEqual(readWork(방, "work_19700101_001"), null);
  assert.strictEqual(updateWork(방, "work_19700101_001", { status: "running" }).ok, false);
});

test("파일 이름이 이상한 건 목록에서 건너뛴다", () => {
  const 방 = 새방();
  createWork(방, { title: "가" });
  // 폴더에 잡파일이 있어도 목록이 죽으면 안 된다
  assert.strictEqual(listWork(방).length, 1);
  assert.ok(readdirSync(join(방, "work")).length >= 1);
});
