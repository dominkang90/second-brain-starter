import { test } from "node:test";
import assert from "node:assert";
import { 바깥에서온요청인가 } from "../origin-guard.js";

const 요청 = (headers) => ({ headers });
const PORT = 4173;

test("우리 화면에서 온 요청은 통과시킨다", () => {
  assert.strictEqual(바깥에서온요청인가(요청({
    origin: "http://localhost:4173", "sec-fetch-site": "same-origin" }), PORT), false);
  assert.strictEqual(바깥에서온요청인가(요청({
    origin: "http://127.0.0.1:4173", "sec-fetch-site": "same-origin" }), PORT), false);
});

test("주소창에 직접 친 것(sec-fetch-site: none)도 통과시킨다", () => {
  assert.strictEqual(바깥에서온요청인가(요청({ "sec-fetch-site": "none" }), PORT), false);
});

test("악성 사이트에서 온 요청을 막는다", () => {
  // 2026-08-18 실제로 재현한 공격: evil.example.com에서 /api/run/preview를 불렀더니
  // 그대로 200이 나왔고, --dangerously-skip-permissions가 붙은 명령줄이 돌아왔다.
  assert.strictEqual(바깥에서온요청인가(요청({
    origin: "https://evil.example.com", "sec-fetch-site": "cross-site" }), PORT), true);
});

test("Origin만 속여 보내도 막는다", () => {
  // 브라우저는 Origin을 페이지가 못 고치게 붙인다. Sec-Fetch-Site가 없는 옛 브라우저 대비.
  assert.strictEqual(바깥에서온요청인가(요청({ origin: "https://evil.example.com" }), PORT), true);
});

test("Sec-Fetch-Site만 봐도 막는다", () => {
  // Origin이 안 붙는 요청(예: form GET)이라도 이 헤더로 잡는다.
  assert.strictEqual(바깥에서온요청인가(요청({ "sec-fetch-site": "cross-site" }), PORT), true);
  assert.strictEqual(바깥에서온요청인가(요청({ "sec-fetch-site": "same-site" }), PORT), true);
});

test("헤더가 하나도 없으면 통과시킨다 (curl·스크립트)", () => {
  // 브라우저는 이 헤더들을 반드시 붙인다. 안 붙는 건 브라우저가 아니라는 뜻이고,
  // 그건 이 PC에서 도는 내 스크립트다 — 공격 통로가 아니다.
  assert.strictEqual(바깥에서온요청인가(요청({}), PORT), false);
});

test("포트가 다르면 남의 서버다", () => {
  assert.strictEqual(바깥에서온요청인가(요청({ origin: "http://localhost:9999" }), PORT), true);
});
