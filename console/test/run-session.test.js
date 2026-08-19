import { test } from "node:test";
import assert from "node:assert";
import { planRun } from "../run.js";

const 볼트 = "C:\\아무데나\\WIKI";
const UUID꼴 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

test("실행할 때마다 세션 ID를 미리 정해 넘긴다", () => {
  // 이게 없으면 오더를 시켜놓고 나중에 "그거 이어서 해줘"를 할 수 없다.
  // 클로드가 알아서 만든 ID는 우리가 모르기 때문이다.
  const p = planRun("아무거나", 볼트);
  const i = p.args.indexOf("--session-id");
  assert.ok(i !== -1, "세션 ID를 안 넘긴다");
  assert.match(p.args[i + 1], UUID꼴, "UUID 모양이 아니다");
});

test("계획에 세션 ID를 따로 담아 준다", () => {
  // 화면과 기록이 이 값으로 나중에 이어갈 수 있어야 한다.
  const p = planRun("아무거나", 볼트);
  assert.match(p.sessionId, UUID꼴);
  assert.strictEqual(p.args[p.args.indexOf("--session-id") + 1], p.sessionId,
    "넘기는 값과 알려주는 값이 달라서는 안 된다");
});

test("실행할 때마다 다른 ID를 쓴다", () => {
  // 같은 ID를 두 번 쓰면 옛 대화에 새 일이 섞인다.
  assert.notStrictEqual(planRun("가", 볼트).sessionId, planRun("나", 볼트).sessionId);
});
