import { test } from "node:test";
import assert from "node:assert";
import { 코덱스스레드id } from "../activity.js";

// 실제 로그에서 확인한 모양 (2026-08-18):
//   root     → payload.id 있음, parent_thread_id 없음
//   subagent → 둘 다 있음. parent가 진짜 부모 대화다

test("루트 세션은 자기 id로 잇는다", () => {
  // 지금까지는 parent_thread_id만 봐서 루트가 통째로 버려졌다.
  // 사용자가 직접 연 대화가 화면에서 사라지는 셈이라 제일 중요한 걸 놓쳤다.
  const meta = { payload: { id: "01a014a4-aaaa", thread_source: "user" } };
  assert.strictEqual(코덱스스레드id(meta), "01a014a4-aaaa");
});

test("subagent는 부모 id로 잇는다", () => {
  // 보조 작업의 모델·행동은 그걸 시킨 부모 대화 밑에 붙어야 한다.
  const meta = { payload: { id: "01a01380-bbbb", parent_thread_id: "01a0137f-cccc", thread_source: "subagent" } };
  assert.strictEqual(코덱스스레드id(meta), "01a0137f-cccc");
});

test("thread_source가 없어도 parent 유무로 판단한다", () => {
  assert.strictEqual(코덱스스레드id({ payload: { id: "가" } }), "가");
  assert.strictEqual(코덱스스레드id({ payload: { id: "나", parent_thread_id: "다" } }), "다");
});

test("payload가 없으면 null", () => {
  assert.strictEqual(코덱스스레드id({}), null);
  assert.strictEqual(코덱스스레드id({ payload: {} }), null);
});
